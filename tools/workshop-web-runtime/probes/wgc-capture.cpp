#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <chrono>
#include <thread>
#include <memory>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;
using namespace std::chrono_literals;

namespace {
struct State {
 DWORD pid{}; HWND hwnd{};
 GraphicsCaptureItem item{nullptr};
 Direct3D11CaptureFramePool pool{nullptr};
 GraphicsCaptureSession session{nullptr};
 com_ptr<ID3D11Device> d3d;
 com_ptr<ID3D11DeviceContext> context;
 com_ptr<ID3D11Texture2D> staging;
 int width{}, height{};
};
struct Target { DWORD pid{}; HWND hwnd{}; unsigned count{}; };
}

extern "C" __declspec(dllexport) HRESULT OpenProbe(DWORD pid,int width,int height,State** result) noexcept {
 if (!result || !pid || width!=1920 || height!=1080) return E_INVALIDARG;
 *result=nullptr;
 Target target{pid};
 EnumWindows([](HWND hwnd, LPARAM opaque) -> BOOL {
  auto& t=*reinterpret_cast<Target*>(opaque);
  DWORD pid{}; GetWindowThreadProcessId(hwnd,&pid);
  if(pid!=t.pid || !IsWindowVisible(hwnd)) return TRUE;
  wchar_t title[64]{};
  if(GetWindowTextW(hwnd,title,64) && wcscmp(title,L"SombraWgcSyntheticProbe")==0) {
   t.hwnd=hwnd; ++t.count;
  }
  return TRUE;
 }, reinterpret_cast<LPARAM>(&target));
 if(target.count!=1) return HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
 try {
  if(!GraphicsCaptureSession::IsSupported()) return E_NOTIMPL;
  auto s=std::make_unique<State>();
  s->pid=pid; s->hwnd=target.hwnd; s->width=width; s->height=height;
  auto factory=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
  check_hresult(factory->CreateForWindow(s->hwnd,guid_of<IGraphicsCaptureItem>(),put_abi(s->item)));
  auto dims=s->item.Size();
  if(dims.Width!=width || dims.Height!=height) return E_INVALIDARG;
  check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
      nullptr,0,D3D11_SDK_VERSION,s->d3d.put(),nullptr,s->context.put()));
  auto dxgi=s->d3d.as<IDXGIDevice>();
  com_ptr<::IInspectable> inspectable;
  check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(),inspectable.put()));
  auto device=inspectable.as<IDirect3DDevice>();
  s->pool=Direct3D11CaptureFramePool::CreateFreeThreaded(device,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,dims);
  s->session=s->pool.CreateCaptureSession(s->item);
  s->session.IsCursorCaptureEnabled(false);
  D3D11_TEXTURE2D_DESC desc{};
  desc.Width=width;desc.Height=height;
  desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
  desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
  desc.Usage=D3D11_USAGE_STAGING;
  desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
  check_hresult(s->d3d->CreateTexture2D(&desc,nullptr,s->staging.put()));
  s->session.StartCapture();
  *result=s.release();
  return S_OK;
 } catch (hresult_error const& e) {return e.code();} catch(...) {return E_FAIL;}
}

extern "C" __declspec(dllexport) HRESULT ReadProbe(State* s,BYTE* rgba,int capacity,
 unsigned* marker,double* wait_ms,double* copy_ms) noexcept {
 if(!s || !rgba || capacity!=s->width*s->height*4 || !marker || !wait_ms || !copy_ms) return E_INVALIDARG;
 DWORD pid{};GetWindowThreadProcessId(s->hwnd,&pid);
 if(pid!=s->pid) return HRESULT_FROM_WIN32(ERROR_INVALID_WINDOW_HANDLE);
 try {
  auto start=std::chrono::steady_clock::now(), stop=start+2s;
  Direct3D11CaptureFrame frame{nullptr};
  while(std::chrono::steady_clock::now()<stop) {
   frame=s->pool.TryGetNextFrame();
   if(frame) break;
   std::this_thread::sleep_for(1ms);
  }
  if(!frame) return HRESULT_FROM_WIN32(WAIT_TIMEOUT);
  // A stale captured buffer isn't useful for the next presentation.
  if(auto newer=s->pool.TryGetNextFrame())frame=std::move(newer);
  auto acquired=std::chrono::steady_clock::now();
  auto extent=frame.ContentSize();
  if(extent.Width!=s->width || extent.Height!=s->height) return E_INVALIDARG;
  auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
  com_ptr<ID3D11Texture2D> texture;
  check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),texture.put_void()));
  s->context->CopyResource(s->staging.get(),texture.get());
  D3D11_MAPPED_SUBRESOURCE mapped{};
  check_hresult(s->context->Map(s->staging.get(),0,D3D11_MAP_READ,0,&mapped));
  if(mapped.RowPitch<static_cast<UINT>(s->width*4)) {
   s->context->Unmap(s->staging.get(),0);
   return E_INVALIDARG;
  }
  auto bytes=static_cast<BYTE const*>(mapped.pData);
  // Convert BGRA to canvas RGBA while copying each bounded row out of staging.
  for(int y=0;y<s->height;y++){
   auto src=bytes+y*mapped.RowPitch;
   auto dst=rgba+(y*s->width*4);
   for(int x=0;x<s->width*4;x+=4) {
    dst[x]=src[x+2];dst[x+1]=src[x+1];dst[x+2]=src[x];dst[x+3]=src[x+3];
   }
  }
  s->context->Unmap(s->staging.get(),0);
  constexpr int color=(48*1920+48)*4;
  *marker=unsigned(rgba[color])|(unsigned(rgba[color+1])<<8)|(unsigned(rgba[color+2])<<16);
  *wait_ms=std::chrono::duration<double,std::milli>(acquired-start).count();
  *copy_ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-acquired).count();
  return S_OK;
 } catch(hresult_error const& e){return e.code();}catch(...){return E_FAIL;}
}
extern "C" __declspec(dllexport) void CloseProbe(State* s) noexcept {
 if(s){try{s->session.Close();s->pool.Close();}catch(...){} delete s;}
}

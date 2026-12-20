#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <dcomp.h>
#include <dxgi1_2.h>
#include <winrt/Windows.Foundation.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <iostream>
#include <cwchar>
#include <set>
#include <chrono>
#include <thread>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;
using namespace std::chrono_literals;

struct Target { DWORD pid{}; HWND hwnd{}; unsigned count{}; };

int wmain(int argc, wchar_t** argv) {
 if (argc != 2) return 2;
 wchar_t* end;
 auto pid = std::wcstoul(argv[1], &end, 10);
 if (!pid || *end) return 2;
 Target target{pid};
 EnumWindows([](HWND hwnd, LPARAM opaque) -> BOOL {
  auto& t = *reinterpret_cast<Target*>(opaque);
  DWORD pid{}; GetWindowThreadProcessId(hwnd, &pid);
  if (pid != t.pid || !IsWindowVisible(hwnd)) return TRUE;
  wchar_t title[64]{};
  if (GetWindowTextW(hwnd, title, 64) && std::wcscmp(title,L"SombraWgcSyntheticProbe")==0) {
   t.hwnd=hwnd; ++t.count;
  }
  return TRUE;
 }, reinterpret_cast<LPARAM>(&target));
 if (target.count!=1) {std::cerr<<"synthetic window not found\n";return 2;}

 try {
  init_apartment(apartment_type::multi_threaded);
  if (!GraphicsCaptureSession::IsSupported()) {std::cerr<<"WGC unsupported\n"; return 2;}
  auto factory=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
  GraphicsCaptureItem item{nullptr};
  check_hresult(factory->CreateForWindow(target.hwnd,guid_of<IGraphicsCaptureItem>(),put_abi(item)));
  com_ptr<ID3D11Device> d3d;
  com_ptr<ID3D11DeviceContext> context;
  check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
   nullptr,0,D3D11_SDK_VERSION,d3d.put(),nullptr,context.put()));
  auto dxgi=d3d.as<IDXGIDevice>();
  com_ptr<::IInspectable> inspectable;
  check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(),inspectable.put()));
  auto device=inspectable.as<IDirect3DDevice>();
  auto size=item.Size();
  if (size.Width<=0 || size.Height<=0 || size.Width>8192 || size.Height>8192) return 2;
  // The receiving window is newly created by this probe, offscreen and never activatable.
  struct OwnedWindow {
   HWND hwnd;
   ~OwnedWindow(){if (hwnd) DestroyWindow(hwnd);}
  } output{CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,L"STATIC",
    L"SombraWgcTrustedProbe",WS_POPUP,-12000,-12000,size.Width,size.Height,
    nullptr,nullptr,GetModuleHandleW(nullptr),nullptr)};
  if (!output.hwnd) throw_last_error();
  ShowWindow(output.hwnd,SW_SHOWNOACTIVATE);
  com_ptr<IDCompositionDevice> compositor;
  check_hresult(DCompositionCreateDevice(dxgi.get(),__uuidof(IDCompositionDevice),compositor.put_void()));
  com_ptr<IDXGIAdapter> adapter;
  check_hresult(dxgi->GetAdapter(adapter.put()));
  com_ptr<IDXGIFactory2> swapFactory;
  check_hresult(adapter->GetParent(__uuidof(IDXGIFactory2),swapFactory.put_void()));
  DXGI_SWAP_CHAIN_DESC1 chainDesc{};
  chainDesc.Width=size.Width; chainDesc.Height=size.Height;
  chainDesc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
  chainDesc.SampleDesc.Count=1;
  chainDesc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
  chainDesc.BufferCount=2;
  chainDesc.Scaling=DXGI_SCALING_STRETCH;
  chainDesc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
  chainDesc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
  com_ptr<IDXGISwapChain1> chain;
  check_hresult(swapFactory->CreateSwapChainForComposition(d3d.get(),&chainDesc,nullptr,chain.put()));
  com_ptr<IDCompositionTarget> compositionTarget;
  check_hresult(compositor->CreateTargetForHwnd(output.hwnd,TRUE,compositionTarget.put()));
  com_ptr<IDCompositionVisual> visual;
  check_hresult(compositor->CreateVisual(visual.put()));
  check_hresult(visual->SetContent(chain.get()));
  check_hresult(compositionTarget->SetRoot(visual.get()));
  check_hresult(compositor->Commit());

  GraphicsCaptureItem outputItem{nullptr};
  check_hresult(factory->CreateForWindow(output.hwnd,guid_of<IGraphicsCaptureItem>(),put_abi(outputItem)));
  auto outputSize=outputItem.Size();
  if (outputSize.Width!=size.Width || outputSize.Height!=size.Height) return 2;
  auto pool=Direct3D11CaptureFramePool::CreateFreeThreaded(device,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
  auto outputPool=Direct3D11CaptureFramePool::CreateFreeThreaded(device,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
  auto session=pool.CreateCaptureSession(item);
  auto outputSession=outputPool.CreateCaptureSession(outputItem);
  session.IsCursorCaptureEnabled(false);
  outputSession.IsCursorCaptureEnabled(false);
  D3D11_TEXTURE2D_DESC desc{};
  desc.Width=desc.Height=desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
  desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
  desc.Usage=D3D11_USAGE_STAGING;
  desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
  com_ptr<ID3D11Texture2D> sample;
  check_hresult(d3d->CreateTexture2D(&desc,nullptr,sample.put()));
  auto textureOf=[&](Direct3D11CaptureFrame const& frame) {
   auto extent=frame.ContentSize();
   if (extent.Width!=size.Width || extent.Height!=size.Height) throw_hresult(E_INVALIDARG);
   auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
   com_ptr<ID3D11Texture2D> texture;
   check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),texture.put_void()));
   return texture;
  };
  auto pixelOf=[&](ID3D11Texture2D* texture) {
   unsigned x=static_cast<unsigned>(size.Width/2),y=static_cast<unsigned>(size.Height/2);
   D3D11_BOX pixel{x,y,0,x+1,y+1,1};
   context->CopySubresourceRegion(sample.get(),0,0,0,0,texture,0,&pixel);
   D3D11_MAPPED_SUBRESOURCE mapped{};
   check_hresult(context->Map(sample.get(),0,D3D11_MAP_READ,0,&mapped));
   auto bytes=static_cast<unsigned char const*>(mapped.pData);
   unsigned value=unsigned(bytes[0])|(unsigned(bytes[1])<<8)|(unsigned(bytes[2])<<16);
   context->Unmap(sample.get(),0);
   return value;
  };

  outputSession.StartCapture(); session.StartCapture();
  auto until=std::chrono::steady_clock::now()+4s;
  std::set<unsigned> colors, outputColors;
  unsigned frames=0, outputFrames=0;
  while (std::chrono::steady_clock::now()<until && IsWindow(target.hwnd)) {
   MSG message;
   while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)) {
    TranslateMessage(&message); DispatchMessageW(&message);
   }
   if (auto frame=pool.TryGetNextFrame()) {
    auto texture=textureOf(frame);
    com_ptr<ID3D11Texture2D> buffer;
    check_hresult(chain->GetBuffer(0,__uuidof(ID3D11Texture2D),buffer.put_void()));
    context->CopyResource(buffer.get(),texture.get());
    check_hresult(chain->Present(0,0));
    colors.insert(pixelOf(texture.get()));
    ++frames;
   }
   if (auto frame=outputPool.TryGetNextFrame()) {
    auto texture=textureOf(frame);
    outputColors.insert(pixelOf(texture.get()));
    ++outputFrames;
   }
   std::this_thread::sleep_for(2ms);
  }
  session.Close(); pool.Close();
  outputSession.Close(); outputPool.Close();
  unsigned matched=0;
  for (auto color : outputColors) if (colors.count(color)>0) ++matched;
  std::cout<<"width="<<size.Width<<" height="<<size.Height<<" frames="<<frames
   <<" output_frames="<<outputFrames<<" unique_source_pixels="<<colors.size()
   <<" unique_presented_pixels="<<outputColors.size()<<" matched_pixels="<<matched<<"\n";
  return matched>1 ? 0 : 1;
 } catch (hresult_error const& e) {
  std::wcerr<<L"WGC error "<<std::hex<<e.code().value<<L": "<<e.message().c_str()<<L"\n";
  return 2;
 }
}

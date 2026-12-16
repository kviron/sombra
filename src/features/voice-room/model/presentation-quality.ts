import type {PresentationCaptureQuality} from '@/shared/types/presentation';

const resolutions = {480: 854, 720: 1280, 1080: 1920, 1440: 2560} as const;
export const presentationFrameRates = [5, 12, 24, 30, 60] as const;
export const presentationResolutions = [480, 720, 1080, 1440] as const;
export const presentationProfiles = [
 {id: 'motion', label: 'Движение'},
 {id: 'detail', label: 'Чёткий текст'},
 {id: 'custom', label: 'Вручную'}
] as const;

export type PresentationQuality = {
 profile: (typeof presentationProfiles)[number]['id'];
 height: (typeof presentationResolutions)[number];
 frameRate: (typeof presentationFrameRates)[number];
};

export const defaultPresentationQuality: PresentationQuality = {profile: 'custom', height: 1080, frameRate: 30};

export function readPresentationQuality(value: unknown): PresentationQuality {
 if (!value || typeof value !== 'object') return defaultPresentationQuality;
 return {
  profile: presentationProfiles.find(profile => 'profile' in value && profile.id === value.profile)?.id ?? 'custom',
  height:
   presentationResolutions.find(height => 'height' in value && height === value.height) ??
   defaultPresentationQuality.height,
  frameRate:
   presentationFrameRates.find(rate => 'frameRate' in value && rate === value.frameRate) ??
   defaultPresentationQuality.frameRate
 };
}

export function presentationCaptureQuality(quality: PresentationQuality, direct: boolean): PresentationCaptureQuality {
 let {height, frameRate} = quality;
 if (quality.profile === 'motion') {
  height = direct ? 1080 : 720;
  frameRate = direct ? 60 : 30;
 } else if (quality.profile === 'detail') {
  height = 1080;
  frameRate = direct ? 30 : 5;
 }
 if (!direct) {
  if (height === 1440) height = 1080;
  if (frameRate === 60) frameRate = 30;
 }
 return {width: resolutions[height], height, frameRate};
}

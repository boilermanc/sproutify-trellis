export const MOTION_POST_STANDARD_MODEL = "grok-imagine-video-1.5";
export const MOTION_POST_LITE_MODEL = "grok-imagine-video-1.5-lite";

export const MOTION_POST_MODELS = {
  [MOTION_POST_STANDARD_MODEL]: {
    label: "Grok Imagine 1.5",
    centsPerSecond: { "480p": 8, "720p": 14, "1080p": 25 },
  },
  [MOTION_POST_LITE_MODEL]: {
    label: "Grok Imagine 1.5 Lite",
    centsPerSecond: { "480p": 2, "720p": 3, "1080p": 14 },
  },
} as const;

export type MotionPostModel = keyof typeof MOTION_POST_MODELS;
export type MotionPostResolution = keyof (typeof MOTION_POST_MODELS)[MotionPostModel]["centsPerSecond"];

export function isMotionPostModel(value: unknown): value is MotionPostModel {
  return typeof value === "string" && Object.hasOwn(MOTION_POST_MODELS, value);
}

export function estimateMotionPostCost(
  model: MotionPostModel,
  resolution: MotionPostResolution,
  durationSeconds: number,
): number {
  const imageInputCents = 1;
  return (MOTION_POST_MODELS[model].centsPerSecond[resolution] * durationSeconds + imageInputCents) / 100;
}

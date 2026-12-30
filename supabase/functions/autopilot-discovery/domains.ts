// Shared by the worker and the review client. Never navigate to a model-supplied URL.
export const BRAND_SITES: Record<string, string> = {
  atlurbanfarms: 'https://atlurbanfarms.com/',
  rekkrd: 'https://rekkrd.com/',
  rejoice: 'https://letsrejoice.app/',
  frontageiq: 'https://frontageiq.com/',
  '247-morning-brief': 'https://247morningbrief.com/',
  'sweetwater-technology': 'https://sweetwater.technology/',
  pera: 'https://hellopera.com/',
};

const links: Record<string, RegExp> = {
  atlurbanfarms: /^https:\/\/api\.weather\.gov\/gridpoints\/FFC\/51,87\/forecast#\d{4}-\d{2}-\d{2}$/,
  rekkrd: /^https:\/\/craftrecordings\.com\/blogs\/news\/[a-z0-9-]+$/,
  rejoice: /^https:\/\/aa\.usno\.navy\.mil\/api\/rstt\/oneday\?date=\d{4}-\d{2}-\d{2}&coords=33\.749,-84\.388&tz=-5&dst=true$/,
  frontageiq: /^https:\/\/geo\.forsythco\.com\/gis3\/rest\/services\/Public_EnerGovPlans\/Building_Permits\/FeatureServer\/0#\d{4}-\d{2}-\d{2}$/,
  '247-morning-brief': /^https:\/\/api\.weather\.gov\/gridpoints\/FFC\/(?:51,99|53,101)\/forecast\/hourly#\d{4}-\d{2}-\d{2}$/,
  'sweetwater-technology': /^https:\/\/workspaceupdates\.googleblog\.com\/\d{4}\/\d{2}\/[a-zA-Z0-9_-]+\.html$/,
  pera: /^https:\/\/blogs\.loc\.gov\/folklife\/\d{4}\/\d{2}\/[a-z0-9-]+\/$/,
};

export function isDiscoveryUrl(brand: string, value: string): boolean {
  if (!Object.hasOwn(BRAND_SITES, brand) || typeof value !== 'string' || value.length > 500 ||
      !value.startsWith('https://') || /[\s\\\u0000-\u001f]/.test(value)) return false;
  return value === BRAND_SITES[brand] || links[brand].test(value);
}

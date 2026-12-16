// Copied verbatim from the LANforge Manager WebUI (~/nw/webGUI/frontend/src/manager/utils/radioBands.js):
// the same radio/band compatibility rules as its Add Station dialog. Re-copy to pick up changes.
import { detectWifiGeneration } from './radioImages';

const EXACT_MODE_TO_SUPPORTED_BANDS = {
  '802.11abgn': '2.4GHz, 5GHz',
  '802.11abgn-ac': '2.4GHz, 5GHz',
  '802.11an-ac': '5GHz',
  '802.11bgn-ac': '2.4GHz',
  '802.11bgn-be': '2.4GHz',
  '802.11an-be': '5GHz',
  '802.11a-be': '6GHz',
};

const TRI_BAND_DRIVER_HINTS = [
  'ax210',
  'be200',
  'mt7916',
  'mt7921',
  'mt7922',
  'mt7925',
  'mt7996',
];

const includesAny = (value, hints) => hints.some((hint) => value.includes(hint));

// The MT7990 is a dual-band (2.4 + 5 GHz) Wi-Fi 7 chip. mt76 drives it with the
// same mt7996e kernel module as the tri-band MT7996, so the module name alone
// can't tell them apart: match the chip id ("mt7990" / "mtk7990") and let it win
// over the 7996 tri-band hint.
const MTK7990_PATTERN = /\bmtk?7990/;
const MTK7996_PATTERN = /\bmtk?7996/;

const isTriBandDriver = (driverText) => (
  !MTK7990_PATTERN.test(driverText) && includesAny(driverText, TRI_BAND_DRIVER_HINTS)
);

export const getSupportedBandsForRadio = (modeOrCapabilities = '', driver = '') => {
  const mode = String(modeOrCapabilities).toLowerCase().trim();
  const driverText = String(driver).toLowerCase();

  if (!mode) {
    return 'N/A';
  }

  if (EXACT_MODE_TO_SUPPORTED_BANDS[mode]) {
    return EXACT_MODE_TO_SUPPORTED_BANDS[mode];
  }

  if (mode.includes('6e') || mode.includes('6ghz')) {
    return '2.4GHz, 5GHz, 6GHz';
  }

  if (mode === '802.11abgn-acax' || mode === '802.11abgn-ax') {
    return isTriBandDriver(driverText)
      ? '2.4GHz, 5GHz, 6GHz'
      : '2.4GHz, 5GHz';
  }

  if (mode === '802.11abgn-be') {
    return isTriBandDriver(driverText)
      ? '2.4GHz, 5GHz, 6GHz'
      : '2.4GHz, 5GHz';
  }

  if (isTriBandDriver(driverText) && (mode.includes('ax') || mode.includes('be'))) {
    return '2.4GHz, 5GHz, 6GHz';
  }

  return 'N/A';
};

// Intel wifi chips (client-focused NICs) don't support hostapd VAP creation
// outside 2.4GHz, even though they report 5GHz/6GHz as supported client bands.
const INTEL_VAP_DRIVER_HINTS = ['ax200', 'ax210', 'be200', 'iwlwifi', 'iwlagn'];

export const isIntelDriver = (driver = '') =>
  INTEL_VAP_DRIVER_HINTS.some((hint) => String(driver).toLowerCase().includes(hint));

const getRadioBareName = (radioName = '') => {
  const parts = String(radioName).split('.');
  return parts.length >= 3 ? parts.slice(2).join('.') : String(radioName);
};

// A radio is a "combined" (tri-band) phy if some other radio in the list
// declares it as its `parent dev` — i.e. it has per-band sub-phys.
export const buildCombinedPhyNames = (radioData = {}) => {
  const combined = new Set();
  Object.values(radioData || {}).forEach((data) => {
    const parentDev = String(data?.['parent dev'] || '').trim();
    if (parentDev) combined.add(parentDev);
  });
  return combined;
};

export const isCombinedPhy = (radioName, radioData = {}, combinedPhyNames = null) => {
  const data = radioData?.[radioName] || {};
  const bareName = String(data.name || getRadioBareName(radioName)).trim();
  const combinedSet = combinedPhyNames || buildCombinedPhyNames(radioData);
  return combinedSet.has(bareName);
};

const getSubPhyOperatingBand = (data = {}) => {
  if (!String(data?.['parent dev'] || '').trim()) return null;

  const frequency = parseFloat(data.frequency ?? data.freq ?? data['center frequency']);
  if (Number.isFinite(frequency) && frequency > 0) {
    if (frequency >= 2400 && frequency < 2500) return 2;
    if (frequency >= 4900 && frequency < 5925) return 5;
    if (frequency >= 5925 && frequency <= 7125) return 6;
  }

  const channel = parseFloat(data.channel);
  if (Number.isFinite(channel) && channel > 0) {
    if (channel >= 1 && channel <= 14) return 2;
    if (channel >= 32 && channel <= 177) return 5;
    if (channel > 177) return 6;
  }

  return null;
};

// Whether a radio can be offered as a single-band (VAP or STA) radio for the
// given band: it must report that band as supported, must not be an Intel
// radio outside 2.4GHz (no VAP support there), and must not be a combined
// tri-band phy when per-band sub-phys are the better fit for single-band setups.
export const isRadioUsableForBand = (radioName, band, radioData = {}, combinedPhyNames = null, role = 'ap') => {
  const data = radioData?.[radioName] || {};
  const subPhyOperatingBand = getSubPhyOperatingBand(data);
  if (subPhyOperatingBand !== null && subPhyOperatingBand !== band) return false;
  const supportedBands = getSupportedBandsForRadio(data.mode || data.capabilities || '', data.driver || '');
  const bandLabel = band === 2 ? '2.4GHz' : `${band}GHz`;
  if (subPhyOperatingBand === null && !supportedBands.includes(bandLabel)) return false;
  if (role === 'ap' && band !== 2 && isIntelDriver(data.driver)) return false;
  if (isCombinedPhy(radioName, radioData, combinedPhyNames)) return false;
  return true;
};

export const isIntelBe200Radio = (radioName, radioData = {}) => (
  String(radioData?.[radioName]?.driver || '').toLowerCase().includes('be200')
);

const getRadioIdentity = (radioName, radioData = {}) => {
  const radioInfo = radioData?.[radioName] || {};
  return `${radioInfo.driver || ''} ${radioInfo.hardware || ''}`.toLowerCase();
};

export const isMtkRadio = (radioName, radioData = {}) => {
  const identity = getRadioIdentity(radioName, radioData);
  return identity.includes('mediatek') || identity.includes('mtk') || /\bmt\d{4}/.test(identity);
};

export const isMtk7990Radio = (radioName, radioData = {}) => (
  MTK7990_PATTERN.test(getRadioIdentity(radioName, radioData))
);

export const isMtk7996Radio = (radioName, radioData = {}) => {
  const identity = getRadioIdentity(radioName, radioData);
  return MTK7996_PATTERN.test(identity) && !MTK7990_PATTERN.test(identity);
};

// MediaTek Wi-Fi 7 chips with a combined (MLO) interface: MT7996 and MT7990.
export const isMtk799xRadio = (radioName, radioData = {}) => (
  isMtk7996Radio(radioName, radioData) || isMtk7990Radio(radioName, radioData)
);

// --- Station bandwidth limits ------------------------------------------------

export const STATION_BANDWIDTH_OPTIONS = ['20', '40', '80', '160', '320'];

// Widest channel each Wi-Fi generation supports.
const MAX_BANDWIDTH_BY_GENERATION = {
  wifi4: 40,
  wifi5: 160,
  wifi6: 160,
  wifi6e: 160,
  wifi7: 320,
};

// Widest station bandwidth (MHz) a radio supports: its Wi-Fi generation's limit,
// capped by its bands (2.4 GHz only -> 40 MHz; no 6 GHz -> 160 MHz, since
// 320 MHz channels exist only in 6 GHz). Returns null when nothing is known.
export const getMaxStationBandwidthForRadio = (radioName, radioData = {}) => {
  const radioInfo = radioData?.[radioName];
  if (!radioInfo) return null;

  const modeOrCapabilities = radioInfo.mode || radioInfo.capabilities || '';
  const generation = detectWifiGeneration({ modeOrCapabilities, driver: radioInfo.driver || '' });
  const generationMax = MAX_BANDWIDTH_BY_GENERATION[generation] ?? null;

  const bands = getSupportedBandsForRadio(modeOrCapabilities, radioInfo.driver || '');
  let bandMax = null;
  if (bands !== 'N/A') {
    if (!bands.includes('5GHz') && !bands.includes('6GHz')) bandMax = 40;
    else if (!bands.includes('6GHz')) bandMax = 160;
  }

  const limits = [generationMax, bandMax].filter((value) => value !== null);
  return limits.length ? Math.min(...limits) : null;
};

// Widest bandwidth every one of the radios supports (null = no limit known).
export const getMaxStationBandwidthForRadios = (radioNames = [], radioData = {}) => {
  const limits = radioNames
    .map((radioName) => getMaxStationBandwidthForRadio(radioName, radioData))
    .filter((value) => value !== null);
  return limits.length ? Math.min(...limits) : null;
};

// --- MLMR band combinations --------------------------------------------------

export const MLMR_BAND_COMBINATIONS = [
  { value: '2', label: '2GHz' },
  { value: '5', label: '5GHz' },
  { value: '6', label: '6GHz' },
  { value: '2+5', label: '2GHz + 5GHz' },
  { value: '2+6', label: '2GHz + 6GHz' },
  { value: '5+6', label: '5GHz + 6GHz' },
  { value: '2+5+6', label: '2GHz + 5GHz + 6GHz' },
];

const MLMR_DEFAULT_BAND_COMBINATION = '2+5+6';
const MTK7990_MLMR_BAND_COMBINATIONS = ['2+5'];

// Band combinations the MLMR station can use on a radio. The dual-band MT7990
// only supports 2.4 + 5 GHz MLO; every other radio keeps the full list.
export const getMlmrSupportedBandCombinations = (radioName, radioData = {}) => (
  isMtk7990Radio(radioName, radioData)
    ? MTK7990_MLMR_BAND_COMBINATIONS
    : MLMR_BAND_COMBINATIONS.map(({ value }) => value)
);

export const getDefaultMlmrBandCombination = (radioName, radioData = {}) => {
  const supported = getMlmrSupportedBandCombinations(radioName, radioData);
  return supported.includes(MLMR_DEFAULT_BAND_COMBINATION) ? MLMR_DEFAULT_BAND_COMBINATION : supported[0];
};

// --- eMLSR radio requirements ------------------------------------------------
// Shared by the Virtual Test Setup gate/warning and RunEmlsrModal's dropdowns
// so both always agree on which band combinations can be filled.

// Band combinations the eMLSR form can offer, in dropdown order.
export const EMLSR_BAND_COMBINATIONS = ['2+5', '5+6', '2+6', '2+5+6'];

const EMLSR_BAND_LABELS = { 2: '2.4 GHz', 5: '5 GHz', 6: '6 GHz' };

// Radios offered in the eMLSR alien AP / alien STA dropdown for a band:
// band-capable, never a combined phy, and MTK-only for 5/6 GHz alien APs.
export const getEmlsrAlienRadioOptions = (radioNames, band, role, radioData = {}, combinedPhyNames = null) => {
  const combined = combinedPhyNames || buildCombinedPhyNames(radioData);
  return radioNames.filter((radio) => (
    isRadioUsableForBand(radio, band, radioData, combined, role)
    && (band === 2 || role !== 'ap' || isMtkRadio(radio, radioData))
  ));
};

// For every band combination, report which roles cannot get their own radio.
// Each role (main station, and an alien AP + alien STA per band) needs a
// separate radio entry; per-band sub-phys of one MTK7996/MTK7990 count separately.
// Returns [{ combo: '5+6', missing: ['6 GHz Alien STA', ...] }, ...] in
// EMLSR_BAND_COMBINATIONS order; `missing` is empty for a usable combination.
export const getEmlsrCombinationStatus = (radioNames = [], radioData = {}) => {
  const combinedPhyNames = buildCombinedPhyNames(radioData);
  const mainSlot = {
    label: 'Main Station (Intel BE200)',
    options: radioNames.filter((name) => isIntelBe200Radio(name, radioData)),
  };

  return EMLSR_BAND_COMBINATIONS.map((combo) => {
    const bands = combo.split('+').map(Number);
    const slots = [
      mainSlot,
      ...bands.flatMap((band) => [
        {
          label: `${EMLSR_BAND_LABELS[band]} Alien AP${band === 2 ? '' : ' (MTK)'}`,
          options: getEmlsrAlienRadioOptions(radioNames, band, 'ap', radioData, combinedPhyNames),
        },
        {
          label: `${EMLSR_BAND_LABELS[band]} Alien STA`,
          options: getEmlsrAlienRadioOptions(radioNames, band, 'sta', radioData, combinedPhyNames),
        },
      ]),
    ];

    const owner = new Map(); // radio -> slot index
    const tryAssign = (slotIndex, visited) => slots[slotIndex].options.some((radio) => {
      if (visited.has(radio)) return false;
      visited.add(radio);
      if (!owner.has(radio) || tryAssign(owner.get(radio), visited)) {
        owner.set(radio, slotIndex);
        return true;
      }
      return false;
    });
    slots.forEach((_, index) => tryAssign(index, new Set()));

    const filled = new Set(owner.values());
    return {
      combo,
      missing: slots.filter((_, index) => !filled.has(index)).map((slot) => slot.label),
    };
  });
};

export const getUsableEmlsrCombinations = (radioNames, radioData) => (
  getEmlsrCombinationStatus(radioNames, radioData)
    .filter(({ missing }) => missing.length === 0)
    .map(({ combo }) => combo)
);

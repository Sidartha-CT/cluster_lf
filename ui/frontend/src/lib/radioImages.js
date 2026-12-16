// Copied verbatim from the LANforge Manager WebUI (~/nw/webGUI/frontend/src/manager/utils/radioImages.js).
const WIFI4_IMAGE = '/Manager/wifi_4_radio.png';
const WIFI5_IMAGE = '/Manager/wifi_5_radio.png';
const WIFI6_IMAGE = '/Manager/wifi_6_radio.png';
const WIFI7_IMAGE = '/Manager/wifi_7_radio.png';
const ETHERNET_IMAGE = '/Manager/ethernet.png';

const hasAny = (text, tokens) => tokens.some((token) => text.includes(token));

const DRIVER_FAMILY_TO_GENERATION = [
  { tokens: ['ath9k'], generation: 'wifi4' },
  { tokens: ['ath10k-w1', 'ath10k- w1', 'ath10k-w2', 'ath10k- w2', 'ath10k'], generation: 'wifi5' },
  { tokens: ['mt7915', 'ax200'], generation: 'wifi6' },
  { tokens: ['mt7916', 'mt7921', 'mt7922', 'ax210'], generation: 'wifi6e' },
  { tokens: ['mt7925', 'mt7990', 'mtk7990', 'mt7996', 'be200'], generation: 'wifi7' },
];

const detectGenerationFromDriver = (driverText = '') => {
  for (const entry of DRIVER_FAMILY_TO_GENERATION) {
    if (hasAny(driverText, entry.tokens)) {
      return entry.generation;
    }
  }
  return null;
};

const detectGenerationFromCapabilities = (modeText = '') => {
  // Normalize examples like "802.11abgn-AX" -> lower-case checks only.
  // Priority matters: be > 6e > ax > ac > n
  if (modeText.includes('be') || modeText.includes('-be')) return 'wifi7';
  if (modeText.includes('6e') || modeText.includes('6ghz') || modeText.includes('-6e') ) return 'wifi6e';
  if (modeText.includes('ax') || modeText.includes('-ax')) return 'wifi6';
  if (modeText.includes('ac') || modeText.includes('-ac')) return 'wifi5';
  if (modeText.includes('n') || modeText.includes('-n')) return 'wifi4';
  return null;
};

export const detectWifiGeneration = ({ modeOrCapabilities = '', driver = '' } = {}) => {
  const modeText = String(modeOrCapabilities || '').toLowerCase();
  const driverText = String(driver || '').toLowerCase();

  // 1) Capabilities/mode mapping (primary)
  const fromCapabilities = detectGenerationFromCapabilities(modeText);
  if (fromCapabilities) return fromCapabilities;
  return detectGenerationFromDriver(driverText);
};

export const getRadioImageByGeneration = ({ modeOrCapabilities = '', driver = '', isEthernet = false } = {}) => {
  if (isEthernet) return ETHERNET_IMAGE;

  const generation = detectWifiGeneration({ modeOrCapabilities, driver });
  if (generation === 'wifi7') return WIFI7_IMAGE;
  if (generation === 'wifi6e') return WIFI6_IMAGE;
  if (generation === 'wifi6') return WIFI6_IMAGE;
  if (generation === 'wifi5') return WIFI5_IMAGE;
  if (generation === 'wifi4') return WIFI4_IMAGE;

  // 3) Default fallback: caller will render default icon.
  return null;
};

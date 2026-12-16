// Which radios on a resource LANforge can carry a station for a DUT, using the
// LANforge Manager WebUI's own rules (radioBands.js, copied verbatim).
import { buildCombinedPhyNames, getSupportedBandsForRadio, isRadioUsableForBand } from './radioBands'

const toBandNumber = (band) => (Number(band) === 2.4 ? 2 : Number(band))

export const bandLabel = (band) => (Number(band) === 2.4 ? '2.4 GHz' : `${band} GHz`)

// Free station slots on a radio: null = unknown, -1 max_sta means "AUTO" (no fixed limit).
const freeSlots = (info) => {
  const max = Number(info?.max_sta)
  if (!Number.isFinite(max) || max === 0) return null
  if (max === -1) return Infinity
  const used = Number(info?.stations_up || 0) + Number(info?.stations_down || 0)
  return max - used
}

/**
 * Radios on this resource usable as a station for any of the DUT's bands.
 * Returns [{ eid, name, bands, freeSlots, isMgmtRadio }], best choice first:
 * a radio other than the one the current management station uses (a new
 * station on that radio could retune it and drop management), then the one
 * with the most free station slots.
 */
export function compatibleRadios(agent, dut) {
  const radios = agent?.radios || {}
  if (!dut) return []
  const combined = buildCombinedPhyNames(radios)
  const mgmtRadio = agent?.mgmt_station?.radio
  const bands = (dut.bands || []).map(toBandNumber)

  return Object.entries(radios)
    .filter(([, info]) => !info.phantom)
    .filter(([eid]) => bands.some((band) => isRadioUsableForBand(eid, band, radios, combined, 'sta')))
    .map(([eid, info]) => ({
      eid,
      name: info.name || eid.split('.').slice(2).join('.'),
      bands: getSupportedBandsForRadio(info.capabilities || '', info.driver || ''),
      freeSlots: freeSlots(info),
      isMgmtRadio: (info.name || eid.split('.').pop()) === mgmtRadio,
    }))
    // The new station is created before the old one is removed, so it needs a free slot.
    .filter((radio) => radio.freeSlots === null || radio.freeSlots > 0)
    .sort((a, b) => (a.isMgmtRadio - b.isMgmtRadio)
      || ((b.freeSlots ?? 0) - (a.freeSlots ?? 0)))
}

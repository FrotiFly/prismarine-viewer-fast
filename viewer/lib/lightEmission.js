// The block light a state gives off (Blocks.java, lightLevel), where it depends on the state: minecraft-data has
// one number for a block, whatever state it is in. Derived from Minecraft 26.1.2.
const WHEN_LIT = {
  furnace: 13,
  blast_furnace: 13,
  smoker: 13,
  redstone_ore: 9,
  deepslate_redstone_ore: 9,
  redstone_torch: 7,
  redstone_wall_torch: 7,
  redstone_lamp: 15,
  campfire: 15,
  soul_campfire: 10
}
const BULBS = { '': 15, exposed_: 12, weathered_: 8, oxidized_: 4 }
const TRIAL_SPAWNER = { inactive: 0, waiting_for_players: 4, active: 8, waiting_for_reward_ejection: 8, ejecting_reward: 8, cooldown: 0 }
const VAULT = { inactive: 6, active: 12, unlocking: 12, ejecting: 12 }

const is = (value) => value === true || value === 'true'

// `general`: what minecraft-data says of the block
function lightEmission (name, properties, general = 0) {
  if (WHEN_LIT[name] !== undefined && properties.lit !== undefined) return is(properties.lit) ? WHEN_LIT[name] : 0
  if (name.endsWith('copper_bulb')) return is(properties.lit) ? BULBS[name.replace('waxed_', '').slice(0, -'copper_bulb'.length)] ?? 15 : 0
  if (name.endsWith('candle_cake')) return is(properties.lit) ? 3 : 0
  if (name === 'candle' || name.endsWith('_candle')) return is(properties.lit) ? 3 * Number(properties.candles) : 0
  if (name === 'sea_pickle') return is(properties.waterlogged) ? 3 + 3 * Number(properties.pickles) : 0
  if (name === 'light' && properties.level !== undefined) return Number(properties.level)
  if (name === 'respawn_anchor') return Math.floor(Number(properties.charges) / 4 * 15)
  if (name.startsWith('cave_vines')) return is(properties.berries) ? 14 : 0
  if (name === 'glow_lichen' && properties.up !== undefined) return ['up', 'down', 'north', 'south', 'west', 'east'].some(side => is(properties[side])) ? 7 : 0
  if (name === 'trial_spawner') return TRIAL_SPAWNER[properties.trial_spawner_state] ?? general
  if (name === 'vault') return VAULT[properties.vault_state] ?? general
  return general
}

module.exports = { lightEmission }

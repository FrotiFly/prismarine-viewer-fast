// The game's fog and the game's lighting of entities, put into three.js's own shader chunks so that
// every material of the scene gets them (the world, entities, block entities, dropped items) without
// each having to be written as a shader of its own. Derived from Minecraft 26.1.2:
//
//  - assets/minecraft/shaders/include/fog.glsl: a fragment is fogged by the larger of two linear ramps,
//    the "environmental" one over its distance from the camera and the "render distance" one over its
//    cylindrical distance (the larger of the horizontal distance and the height difference); both
//    distances are computed per vertex.
//  - assets/minecraft/shaders/include/light.glsl with com.mojang.blaze3d.platform.Lighting: entities
//    (and what is drawn like them: chests, beds, signs, dropped items) are lit by two fixed directional
//    lights of 0.6 over an ambient 0.4, capped at 1, and multiplied by the lightmap where they stand.
//    Terrain is not lit this way: its faces carry a fixed shade per direction (see models.js).

// What every fogged material reads besides three's own fogColor, fogNear and fogFar (which carry the
// game's fog colour and its render-distance ramp): the environmental ramp's start and end, in blocks
const fogUniforms = {
  mcFogEnv: { value: null },
  // the second of the two lights entities are lit by, which the dimension decides (setEntityLights)
  mcLight1: { value: null }
}

// Lighting.DIFFUSE_LIGHT_0 and DIFFUSE_LIGHT_1, normalised: (0.2, 1, -0.7) and (-0.2, 1, 0.7); in the nether
// (Lighting.updateLevel, its cardinal_light) the second comes from below: NETHER_DIFFUSE_LIGHT_1, (-0.2, -1, 0.7)
const LIGHT_0 = [0.16169041669088866, 0.8084520834544432, -0.5659164584181102]
const LIGHT_1 = [-0.16169041669088866, 0.8084520834544432, 0.5659164584181102]
const NETHER_LIGHT_1 = [-0.16169041669088866, -0.8084520834544432, 0.5659164584181102]

// The second light for a dimension's cardinal_light ('default' or 'nether')
function secondLight (cardinalLight = 'default') {
  return cardinalLight === 'nether' ? NETHER_LIGHT_1 : LIGHT_1
}

// The brightness light.glsl gives a surface with a world-space normal ([x, y, z], unit length)
function entityLight (normal, cardinalLight = 'default') {
  const sum = [LIGHT_0, secondLight(cardinalLight)].reduce((acc, l) => acc + Math.max(0, l[0] * normal[0] + l[1] * normal[1] + l[2] * normal[2]), 0)
  return Math.min(1, sum * 0.6 + 0.4)
}

// Light entities as they are in a dimension (once installShading has run)
function setEntityLights (cardinalLight = 'default') {
  fogUniforms.mcLight1.value?.fromArray(secondLight(cardinalLight))
}

// fog.glsl's total_fog_value for a point: `spherical` and `cylindrical` are its two distances
function fogValue (spherical, cylindrical, { environmentalStart, environmentalEnd, renderDistanceStart, renderDistanceEnd }) {
  const ramp = (distance, start, end) => distance <= start ? 0 : distance >= end ? 1 : (distance - start) / (end - start)
  return Math.max(ramp(spherical, environmentalStart, environmentalEnd), ramp(cylindrical, renderDistanceStart, renderDistanceEnd))
}

let installed = null

// Replace three's fog and Lambert lighting chunks. Idempotent; returns the shared uniforms.
function installShading (THREE) {
  if (installed === THREE) return fogUniforms
  installed = THREE
  fogUniforms.mcFogEnv.value = new THREE.Vector2(0, 1024)
  fogUniforms.mcLight1.value = new THREE.Vector3(...LIGHT_1)

  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying vec2 vMcFog;\n#endif'
  // view space back to world axes (the camera only rotates and moves): v * mat3(viewMatrix) is the
  // transpose of the view rotation applied to v
  THREE.ShaderChunk.fog_vertex = [
    '#ifdef USE_FOG',
    '\tvec3 mcFogRelative = mvPosition.xyz * mat3( viewMatrix );',
    '\tvMcFog = vec2( length( mvPosition.xyz ), max( length( mcFogRelative.xz ), abs( mcFogRelative.y ) ) );',
    '#endif'
  ].join('\n')
  THREE.ShaderChunk.fog_pars_fragment = [
    '#ifdef USE_FOG',
    '\tuniform vec3 fogColor;',
    '\tuniform float fogNear;',
    '\tuniform float fogFar;',
    '\tuniform vec2 mcFogEnv;',
    '\tvarying vec2 vMcFog;',
    '#endif'
  ].join('\n')
  THREE.ShaderChunk.fog_fragment = [
    '#ifdef USE_FOG',
    '\tfloat mcFogEnvironmental = clamp( ( vMcFog.x - mcFogEnv.x ) / ( mcFogEnv.y - mcFogEnv.x ), 0.0, 1.0 );',
    '\tfloat mcFogRenderDistance = clamp( ( vMcFog.y - fogNear ) / ( fogFar - fogNear ), 0.0, 1.0 );',
    '\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, max( mcFogEnvironmental, mcFogRenderDistance ) );',
    '#endif'
  ].join('\n')

  // MeshLambertMaterial: the scene's lights are not used; the two fixed lights are. three multiplies
  // what is left here by the diffuse colour over pi, hence the pi. (vIndirectFront stays zero: the
  // ambient 0.4 is part of the formula.)
  THREE.ShaderChunk.lights_lambert_vertex = [
    'vec3 mcWorldNormal = inverseTransformDirection( normalize( transformedNormal ), viewMatrix );',
    `vec2 mcLightDots = vec2( dot( vec3( ${LIGHT_0.join(', ')} ), mcWorldNormal ), dot( mcLight1, mcWorldNormal ) );`,
    'vLightFront = vec3( PI * min( 1.0, ( max( 0.0, mcLightDots.x ) + max( 0.0, mcLightDots.y ) ) * 0.6 + 0.4 ) );',
    'vIndirectFront = vec3( 0.0 );',
    '#ifdef DOUBLE_SIDED',
    // (entity.vsh lights a vertex by its normal whichever side is seen: the back of a face is lit as its front;
    // but with PER_FACE_LIGHTING, as most entities and armour are drawn, by the normal the other way)
    '#ifdef MC_PER_FACE',
    '\tvLightBack = vec3( PI * min( 1.0, ( max( 0.0, -mcLightDots.x ) + max( 0.0, -mcLightDots.y ) ) * 0.6 + 0.4 ) );',
    '#else',
    '\tvLightBack = vLightFront;',
    '#endif',
    '\tvIndirectBack = vec3( 0.0 );',
    '#endif'
  ].join('\n')

  // entity.fsh: what is hurt is mixed with the overlay texture's red (OverlayTexture) after its own light
  // and before the lightmap, which the red takes too. `mcOverlay` is that red, already in the lightmap's
  // light, and how much of it there is (hurtOverlay below); all nought, as it is unless set, changes nothing.
  const lambert = THREE.ShaderLib.lambert
  if (!lambert.vertexShader.includes('mcLight1')) lambert.vertexShader = 'uniform vec3 mcLight1;\n' + lambert.vertexShader
  if (!lambert.fragmentShader.includes('mcOverlay')) {
    lambert.fragmentShader = 'uniform vec4 mcOverlay;\n' + lambert.fragmentShader.replace('#include <fog_fragment>',
      'gl_FragColor.rgb = gl_FragColor.rgb * ( 1.0 - mcOverlay.a ) + mcOverlay.rgb;\n\t#include <fog_fragment>')
  }

  // every material carries the environmental ramp; a material with a hook of its own calls
  // attachFogUniforms from it
  THREE.Material.prototype.onBeforeCompile = function (shader) {
    attachFogUniforms(shader)
    // (a uniform of the material's own, since each entity is hurt for itself)
    if (this.isMeshLambertMaterial) {
      if (!this.userData.overlay) this.userData.overlay = { value: new THREE.Vector4(0, 0, 0, 0) }
      shader.uniforms.mcOverlay = this.userData.overlay
    }
  }
  return fogUniforms
}

// OverlayTexture: the red of being hurt is 0xB2FF0000, laid on as `mix(overlay.rgb, color.rgb, overlay.a)`
const HURT_SHARE = 1 - 178 / 255

// Redden a material, or stop: `light` is the lightmap's colour where its entity stands
function hurtOverlay (THREE, material, hurt, light = [1, 1, 1]) {
  if (!material.isMeshLambertMaterial) return
  if (!material.userData.overlay) {
    if (!hurt) return
    material.userData.overlay = { value: new THREE.Vector4(0, 0, 0, 0) }
  }
  material.userData.overlay.value.set(hurt ? HURT_SHARE * light[0] : 0, 0, 0, hurt ? HURT_SHARE : 0)
}

// Give a shader being compiled the shared fog uniforms (for a material's own onBeforeCompile)
function attachFogUniforms (shader) {
  shader.uniforms.mcFogEnv = fogUniforms.mcFogEnv
  shader.uniforms.mcLight1 = fogUniforms.mcLight1
}

module.exports = { hurtOverlay, HURT_SHARE, installShading, attachFogUniforms, fogUniforms, entityLight, fogValue, setEntityLights }

// The outlines of glowing entities (LevelRenderer's entity outline target and post_effect/entity_outline.json):
// each glowing entity drawn flat in its outline colour where its pictures are not wholly clear
// (rendertype_outline), over a depth of their own so that they show through anything else; the edges of that
// found (post/entity_sobel), blurred across and down (post/entity_outline_box_blur), and laid over the frame
// (ENTITY_OUTLINE_BLIT: by their alpha).
const THREE = require('three')

const QUAD_VERTEX = 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = vec4(position.xy, 0.0, 1.0);\n}'

const SOBEL = `
uniform sampler2D tIn;
uniform vec2 inSize;
varying vec2 vUv;
void main() {
  vec2 oneTexel = 1.0 / inSize;
  vec4 center = texture2D(tIn, vUv);
  vec4 left = texture2D(tIn, vUv - vec2(oneTexel.x, 0.0));
  vec4 right = texture2D(tIn, vUv + vec2(oneTexel.x, 0.0));
  vec4 up = texture2D(tIn, vUv - vec2(0.0, oneTexel.y));
  vec4 down = texture2D(tIn, vUv + vec2(0.0, oneTexel.y));
  float total = clamp(abs(center.a - left.a) + abs(center.a - right.a) + abs(center.a - up.a) + abs(center.a - down.a), 0.0, 1.0);
  vec3 outColor = center.rgb * center.a + left.rgb * left.a + right.rgb * right.a + up.rgb * up.a + down.rgb * down.a;
  gl_FragColor = vec4(outColor * 0.2, total);
}`

// (its colours averaged, its alphas added: the outline thickens)
const BLUR = `
uniform sampler2D tIn;
uniform vec2 inSize;
uniform vec2 blurDir;
varying vec2 vUv;
void main() {
  vec2 sampleStep = blurDir / inSize;
  float radius = 2.0;
  vec4 blurred = texture2D(tIn, vUv + sampleStep * -1.5) + texture2D(tIn, vUv + sampleStep * 0.5);
  blurred += texture2D(tIn, vUv + sampleStep * radius) / 2.0;
  gl_FragColor = vec4((blurred / (radius + 0.5)).rgb, blurred.a);
}`

const BLIT = 'uniform sampler2D tIn;\nvarying vec2 vUv;\nvoid main() {\n  gl_FragColor = texture2D(tIn, vUv);\n}'

// A glowing entity's picture drawn flat: its outline colour wherever the picture is not wholly clear
const SILHOUETTE_FRAGMENT = 'uniform sampler2D map;\nuniform vec3 outlineColor;\nuniform float hasMap;\nvarying vec2 vUv;\nvoid main() {\n  if (hasMap > 0.5 && texture2D(map, vUv).a == 0.0) discard;\n  gl_FragColor = vec4(outlineColor, 1.0);\n}'
const SILHOUETTE_VERTEX = 'uniform mat3 uvTransform;\nvarying vec2 vUv;\nvoid main() {\n  vUv = ( uvTransform * vec3( uv, 1 ) ).xy;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}'

class EntityOutline {
  constructor () {
    this.scene = new THREE.Scene()
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    const pass = (fragmentShader, uniforms = {}, blending) => new THREE.ShaderMaterial({
      vertexShader: QUAD_VERTEX,
      fragmentShader,
      uniforms: { tIn: { value: null }, inSize: { value: new THREE.Vector2() }, ...uniforms },
      depthTest: false,
      depthWrite: false,
      ...(blending ? { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } : { blending: THREE.NoBlending })
    })
    this.sobel = pass(SOBEL)
    this.blurAcross = pass(BLUR, { blurDir: { value: new THREE.Vector2(1, 0) } })
    this.blurDown = pass(BLUR, { blurDir: { value: new THREE.Vector2(0, 1) } })
    this.blit = pass(BLIT, {}, true)
    this.silhouettes = new Map()
    this.targets = null
    this._size = new THREE.Vector2()
    this._clearColor = new THREE.Color()
    this._swapped = []
  }

  // The render targets at a size: the silhouettes' (its texels taken as they are, with a depth of its own),
  // and two the blur passes read bilinearly
  targetsAt (width, height) {
    if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets
    if (this.targets) for (const target of this.targets.all) target.dispose()
    const make = (filter, depthBuffer) => new THREE.WebGLRenderTarget(width, height, { minFilter: filter, magFilter: filter, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer, stencilBuffer: false })
    const outline = make(THREE.NearestFilter, true)
    const swap = make(THREE.LinearFilter, false)
    const across = make(THREE.LinearFilter, false)
    this.targets = { width, height, outline, swap, across, all: [outline, swap, across] }
    return this.targets
  }

  // The flat material standing in for one of a glowing entity's own
  silhouetteOf (material, color) {
    let silhouette = this.silhouettes.get(material)
    if (!silhouette) {
      silhouette = new THREE.ShaderMaterial({
        vertexShader: SILHOUETTE_VERTEX,
        fragmentShader: SILHOUETTE_FRAGMENT,
        uniforms: { map: { value: null }, uvTransform: { value: new THREE.Matrix3() }, outlineColor: { value: new THREE.Color() }, hasMap: { value: 0 } },
        side: material.side
      })
      this.silhouettes.set(material, silhouette)
      material.addEventListener('dispose', () => {
        silhouette.dispose()
        this.silhouettes.delete(material)
      })
    }
    // (its faces culled as the material's are now: an invisible body seen through culls its back faces)
    silhouette.side = material.side
    const map = material.map
    silhouette.uniforms.map.value = map
    silhouette.uniforms.hasMap.value = map ? 1 : 0
    if (map) {
      if (map.matrixAutoUpdate) map.updateMatrix()
      silhouette.uniforms.uvTransform.value.copy(map.matrix)
    }
    silhouette.uniforms.outlineColor.value.setRGB(color[0], color[1], color[2])
    return silhouette
  }

  runPass (renderer, material, input, output, size) {
    material.uniforms.tIn.value = input.texture
    material.uniforms.inSize.value.set(size.x, size.y)
    this.quad.material = material
    renderer.setRenderTarget(output)
    renderer.render(this.scene, this.camera)
  }

  // After the frame is drawn: `glowing` the meshes that glow, each with its `outlineColor` ([r, g, b], 0..1)
  render (renderer, camera, glowing) {
    if (glowing.length === 0) return
    // (the context's own size: a renderer drawing to a context it did not make may not know it)
    const gl = renderer.getContext()
    const size = this._size.set(gl.drawingBufferWidth, gl.drawingBufferHeight)
    const { outline, swap, across } = this.targetsAt(size.x, size.y)
    const autoClear = renderer.autoClear
    const clearColor = renderer.getClearColor(this._clearColor)
    const clearAlpha = renderer.getClearAlpha()
    renderer.autoClear = false
    renderer.setRenderTarget(outline)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, true, false)
    const swapped = this._swapped
    for (let i = 0; i < glowing.length; i++) {
      const mesh = glowing[i]
      const outlineColor = mesh.outlineColor ?? [1, 1, 1]
      swapped.length = 0
      mesh.traverse((object) => {
        if (!object.isMesh || !object.material || object.name === 'flames' || object.parent?.name === 'flames' || !object.visible) return
        if (Array.isArray(object.material)) return
        swapped.push(object, object.material)
        object.material = this.silhouetteOf(object.material, outlineColor)
      })
      // (the entity alone, where it stands in the world)
      renderer.render(mesh, camera)
      for (let j = 0; j < swapped.length; j += 2) swapped[j].material = swapped[j + 1]
    }
    this.runPass(renderer, this.sobel, outline, swap, size)
    this.runPass(renderer, this.blurAcross, swap, across, size)
    this.runPass(renderer, this.blurDown, across, swap, size)
    this.runPass(renderer, this.blit, swap, null, size)
    renderer.setClearColor(clearColor, clearAlpha)
    renderer.autoClear = autoClear
  }
}

module.exports = { EntityOutline }

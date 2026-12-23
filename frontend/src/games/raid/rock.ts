// 從地裡打出來的石頭：砸地時竄出來的岩刺（`vfx.ts`）和飛起來的碎石（`fx.ts`）共用的外型和材質。
// 石面的起伏、深淺、裂縫照石頭自己的座標在著色器裡算（`noiseMap` 那張雜訊），不管縮放多大，紋路都一樣粗；
// 剛迸出來的時候裂縫裡還燒紅（`heat`，每一塊自己的），一下子就冷掉。
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, MeshStandardMaterial, type Color, type Matrix4, type Texture } from 'three'
import { breathe } from './air'

/** 固定的亂數：每一次開都捏出一樣的石頭 */
function dice(seed: number) {
  let s = seed
  return (lo: number, hi: number) => {
    s = (s * 16807) % 2147483647
    return lo + (s / 2147483647) * (hi - lo)
  }
}

/** 一根岩刺：底在原點、高 1、底部寬 1。不規則的六角，一節一節錯開，越往上越尖 */
function shard(): BufferGeometry {
  const roll = dice(29)
  const sides = 6
  let dx = 0
  let dz = 0
  const rings = [
    [0, 0.5],
    [0.2, 0.46],
    [0.47, 0.31],
    [0.76, 0.17],
  ].map(([y, r], level) => {
    if (level) {
      dx += roll(-0.05, 0.05)
      dz += roll(-0.05, 0.05)
    }
    return Array.from({ length: sides }, (_, i) => {
      const a = ((i + roll(-0.28, 0.28)) / sides) * Math.PI * 2
      const wide = r * roll(0.78, 1.16)
      return [dx + Math.cos(a) * wide, level ? y + roll(-0.05, 0.05) : 0, dz + Math.sin(a) * wide]
    })
  })
  const tip = [dx + roll(-0.05, 0.05), 1, dz + roll(-0.05, 0.05)]
  const out: number[] = []
  const face = (...corners: number[][]) => corners.forEach((c) => out.push(...c))
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    for (let k = 0; k + 1 < rings.length; k++) {
      const [a, b, c, d] = [rings[k][i], rings[k][j], rings[k + 1][i], rings[k + 1][j]]
      if (roll(0, 1) < 0.5) {
        face(a, c, b)
        face(b, c, d)
      } else {
        face(a, d, b)
        face(a, c, d)
      }
    }
    const top = rings[rings.length - 1]
    face(top[i], tip, top[j])
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(out), 3))
  geometry.computeVertexNormals()
  return geometry
}

/** 一塊碎石：半徑大約 1，一面大一面小、有稜有角 */
function chunk(): BufferGeometry {
  const geometry = new IcosahedronGeometry(1, 1)
  const p = geometry.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    // 同一個角在好幾個三角形裡都有一份：照位置算亂數，才會一起動
    const h = Math.abs(Math.sin(Math.round(x * 50) * 12.9 + Math.round(y * 50) * 78.2 + Math.round(z * 50) * 37.7) * 43758.5) % 1
    const r = 0.68 + 0.5 * h
    p.setXYZ(i, x * r, y * r * 0.82, z * r)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** `rooted` 是長在地上的（岩刺）：靠近地面的那一截也燒紅 */
function rockMaterial(noise: Texture, rooted: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true })
  const uniforms = { uNoise: { value: noise }, uRooted: { value: rooted ? 1 : 0 } }
  material.onBeforeCompile = (shader) => {
    breathe(shader)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute float aHeat;
        varying vec3 vRock;
        varying float vHeat;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vRock = position;
        #ifdef USE_INSTANCING
          vRock *= vec3( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 1 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
        #endif
        vHeat = aHeat;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform sampler2D uNoise;
        uniform float uRooted;
        varying vec3 vRock;
        varying float vHeat;
        float rockHeight( vec2 p ) {
          return texture2D( uNoise, p * 0.24 ).r * 0.62 + texture2D( uNoise, p * 0.9 + 0.31 ).g * 0.38;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // 每一面都是平的：看它朝哪個方向，把紋路從那一邊貼上去
        vec3 rockFace = abs( cross( dFdx( vRock ), dFdy( vRock ) ) );
        vec2 rockAt = rockFace.x > max( rockFace.y, rockFace.z ) ? vRock.zy + 3.1 : ( rockFace.y > rockFace.z ? vRock.xz + 7.7 : vRock.xy );
        float rockTop = rockHeight( rockAt );
        float rockSeam = 1.0 - smoothstep( 0.008, 0.06, abs( texture2D( uNoise, rockAt * 0.3 ).a - 0.5 ) );
        diffuseColor.rgb *= ( 0.62 + 1.0 * rockTop ) * ( 1.0 - 0.6 * rockSeam );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 sx = dFdx( -vViewPosition );
          vec3 sy = dFdy( -vViewPosition );
          vec3 r1 = cross( sy, normal );
          vec3 r2 = cross( normal, sx );
          float det = dot( sx, r1 );
          vec2 slope = vec2( rockHeight( rockAt + dFdx( rockAt ) ), rockHeight( rockAt + dFdy( rockAt ) ) ) - rockTop;
          normal = normalize( abs( det ) * normal - sign( det ) * ( slope.x * r1 + slope.y * r2 ) * 0.34 );
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        float rockRoot = uRooted * exp( -max( vRock.y, 0.0 ) * 1.7 );
        totalEmissiveRadiance += mix( vec3( 0.9, 0.06, 0.01 ), vec3( 3.4, 1.0, 0.2 ), vHeat ) * vHeat * ( rockSeam * ( 0.55 + rockRoot ) + rockRoot * rockRoot * 0.4 * rockTop );`,
      )
  }
  return material
}

/** 一批石頭（`count` 塊，一次畫完）：每一格先 `put` 一塊一塊放，最後 `done` */
export class Rocks {
  readonly mesh: InstancedMesh
  private readonly heat: InstancedBufferAttribute
  private readonly count: number
  private n = 0

  constructor(kind: 'shard' | 'chunk', count: number, noise: Texture) {
    const geometry = kind === 'shard' ? shard() : chunk()
    this.count = count
    this.heat = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage)
    geometry.setAttribute('aHeat', this.heat)
    this.mesh = new InstancedMesh(geometry, rockMaterial(noise, kind === 'shard'), count)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
  }

  /** `heat` 是還多燙（0～1） */
  put(matrix: Matrix4, color: Color, heat: number) {
    if (this.n >= this.count) return
    this.mesh.setMatrixAt(this.n, matrix)
    this.mesh.setColorAt(this.n, color)
    this.heat.setX(this.n++, heat)
  }

  done() {
    const { mesh } = this
    mesh.count = this.n
    if (this.n > 0) mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = this.heat.needsUpdate = true
    this.n = 0
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as MeshStandardMaterial).dispose()
    this.mesh.dispose()
  }
}

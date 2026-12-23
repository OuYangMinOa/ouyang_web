// 地板的倒影。場地是一整塊平的地面，所以把鏡頭鏡射到地板底下再畫一次場景，得到的就是完全正確的倒影
// （不是螢幕空間的近似，畫面外的東西也映得出來）。畫成一半解析度、做好一層一層的縮小版：
// 積水取最清楚的那一層，粗糙的石板取糊的（`floor.ts`）。只有「高」畫質才有。
import { HalfFloatType, LinearMipmapLinearFilter, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, Vector4, WebGLRenderTarget, type Object3D, type Scene, type Texture, type WebGLRenderer } from 'three'

/** 放在這一層的東西不會出現在倒影裡（地板本身、草、貼著地面的東西）；主鏡頭兩層都看得到 */
export const NO_MIRROR = 1

const dir = new Vector3()
const up = new Vector3()
const size = new Vector2()
const plane = new Plane()
const clip = new Vector4()
const corner = new Vector4()
const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

export class Mirror {
  /** 世界座標 → 倒影貼圖上的位置 */
  readonly matrix = new Matrix4()
  /** 倒影有多明顯（0 是沒有，也就不用畫） */
  readonly amount = { value: 1 }
  private readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4, generateMipmaps: true, minFilter: LinearMipmapLinearFilter })
  private readonly camera = new PerspectiveCamera()

  get texture(): Texture {
    return this.target.texture
  }

  /** `sky` 是跟著鏡頭走的天空（倒影裡要跟著鏡射過的鏡頭）；`shaded` 是已經有陰影圖了 */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, sky: Object3D, shaded: boolean) {
    if (this.amount.value <= 0) return
    renderer.getDrawingBufferSize(size)
    const w = Math.max(1, Math.ceil(size.x / 2))
    const h = Math.max(1, Math.ceil(size.y / 2))
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h)

    camera.updateMatrixWorld()
    const cam = this.camera
    const at = camera.position
    camera.getWorldDirection(dir)
    up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    cam.position.set(at.x, -at.y, at.z)
    cam.up.set(up.x, -up.y, up.z)
    cam.lookAt(at.x + dir.x, -(at.y + dir.y), at.z + dir.z)
    cam.near = camera.near
    cam.far = camera.far
    cam.updateMatrixWorld()
    cam.projectionMatrix.copy(camera.projectionMatrix)
    this.matrix.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse)

    // 地板以下的東西不能擋在前面：把近的那個裁切面斜過來貼著地板
    plane.set(up.set(0, 1, 0), 0).applyMatrix4(cam.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    const e = cam.projectionMatrix.elements
    corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14])
    clip.multiplyScalar(2 / clip.dot(corner))
    e[2] = clip.x
    e[6] = clip.y
    e[10] = clip.z + 1
    e[14] = clip.w
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()

    const skyAt = sky.position.clone()
    sky.position.copy(cam.position)
    // 陰影沿用上一格的，不為了倒影再算一次；第一格還沒有陰影圖，要先算好才畫得出來
    const shadows = renderer.shadowMap.autoUpdate
    if (shaded) renderer.shadowMap.autoUpdate = false
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.render(scene, cam)
    renderer.setRenderTarget(before)
    renderer.shadowMap.autoUpdate = shadows
    sky.position.copy(skyAt)
  }

  dispose() {
    this.target.dispose()
  }
}

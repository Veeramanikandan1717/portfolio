import * as THREE from "three";
import { DRACOLoader, GLTF, GLTFLoader } from "three-stdlib";
import { setCharTimeline, setAllTimeline } from "../../utils/GsapScroll";
import { decryptFile } from "./decrypt";

// The clothes share one grey material in the model; give each part its own colour.
// Keys are mesh names with dots removed (three.js strips them when loading).
type Style = { color: string; roughness: number };
const SKIN: Style = { color: "#eab896", roughness: 0.6 }; // warm peach skin
const OUTFIT: Record<string, Style> = {
  Plane007: SKIN, // face
  Ear001: SKIN,
  Hand: SKIN,
  BODYSHIRT: { color: "#2d5aa8", roughness: 0.8 }, // blue top
  Neck: { color: "#f3f3f3", roughness: 0.8 }, // white tee collar
  Pant: { color: "#1d2433", roughness: 0.9 }, // dark jeans
  Shoe: { color: "#f4f4f4", roughness: 0.6 }, // white sneakers
  Sole: { color: "#e2e2e2", roughness: 0.7 }, // white soles
  hair: { color: "#9a6a42", roughness: 0.9 }, // caramel brown (shaded per vertex in styleHair)
  Eyebrow: { color: "#6e4a32", roughness: 0.7 }, // brown brows
};

const applyOutfit = (mesh: THREE.Mesh) => {
  const style = OUTFIT[mesh.name.replace(/[^A-Za-z0-9]/g, "")];
  if (!style || Array.isArray(mesh.material)) return;
  const material = (mesh.material as THREE.MeshStandardMaterial).clone();
  material.color.set(style.color);
  material.roughness = style.roughness;
  mesh.material = material;
};

// The model has no smile shape, so bend the mouth groove on the face mesh:
// lift the corners and dip the centre a little. Values are in the face mesh's
// own coordinates, where the mouth sits at y ≈ 12.6 with corners at x ≈ ±0.4.
const SMILE = { centerY: 12.6, cornerX: 0.42, lift: 0.085, minZ: 0.45 };

const applySmile = (mesh: THREE.Mesh) => {
  if (mesh.name.replace(/[^A-Za-z0-9]/g, "") !== "Plane007") return;
  const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (z < SMILE.minZ) continue;
    const ax = Math.abs(x) / SMILE.cornerX;
    if (ax > 1.6) continue;
    // Curve: centre slightly down, corners up; fades out past the corners.
    const curve = ax <= 1 ? ax * ax - 0.3 : 0.7 * (1 - (ax - 1) / 0.6);
    const vertical = Math.exp(-(((y - SMILE.centerY) / 0.2) ** 2));
    position.setY(i, y + SMILE.lift * curve * vertical);
  }
  position.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
};

// Slimmer jaw: narrow the lower face towards the chin. Face mesh coordinates:
// chin at y ≈ 11.9, cheekbones at y ≈ 13.1, front of the face is +z.
const JAW = { top: 13.1, bottom: 12.0, slim: 0.16 };

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const slimJaw = (mesh: THREE.Mesh) => {
  if (mesh.name.replace(/[^A-Za-z0-9]/g, "") !== "Plane007") return;
  const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const z = position.getZ(i);
    const down = smoothstep(JAW.top, JAW.bottom, y); // 0 at cheekbones, 1 at chin
    const front = smoothstep(-0.6, 0.2, z); // jaw and cheeks, not the back of the head
    position.setX(i, position.getX(i) * (1 - JAW.slim * down * front));
  }
  position.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
};

// Short textured quiff: volume on top rising at the front
// and swept back, sides pulled in tight. Worked out in world space from the
// hair's bounds, then written back into the hair mesh.
const HAIR = {
  lift: 0.22, // height of the quiff
  sweep: 0.0, // how far the front pushes forward
  fade: 0.12, // how tight the sides are (small: more pushes them inside the head)
  top: "#9a6a42", // caramel brown
};

const styleHair = (character: THREE.Object3D) => {
  const hair = character.getObjectByName("hair") as THREE.Mesh | undefined;
  const position = hair?.geometry?.getAttribute("position") as
    | THREE.BufferAttribute
    | undefined;
  if (!hair || !position) return;
  character.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(hair);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const toLocal = new THREE.Matrix4().copy(hair.matrixWorld).invert();
  const v = new THREE.Vector3();
  const topColor = new THREE.Color(HAIR.top);
  const colors = new Float32Array(position.count * 3);
  const coords = new Float32Array(position.count * 4);
  const c = new THREE.Color();
  // Points of the head (face mesh) near the hair: hair that touches the head
  // stays where it is, so reshaping never lifts the hairline off the forehead.
  const face = character.getObjectByName("Plane007") as THREE.Mesh | undefined;
  const facePos = face?.geometry?.getAttribute("position") as THREE.BufferAttribute | undefined;
  const faceNormal = face?.geometry?.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const headPoints: THREE.Vector3[] = [];
  const headNormals: THREE.Vector3[] = [];
  if (face && facePos && faceNormal) {
    const toWorldNormal = new THREE.Matrix3().getNormalMatrix(face.matrixWorld);
    for (let i = 0; i < facePos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(facePos, i).applyMatrix4(face.matrixWorld);
      if (p.y <= box.min.y - 0.2) continue;
      headPoints.push(p);
      headNormals.push(new THREE.Vector3().fromBufferAttribute(faceNormal, i).applyMatrix3(toWorldNormal).normalize());
    }
  }
  const original = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(hair.matrixWorld);
    original.copy(v);
    let toHead = Infinity;
    for (const p of headPoints) toHead = Math.min(toHead, p.distanceToSquared(v));
    const free = headPoints.length ? smoothstep(0.06, 0.45, Math.sqrt(toHead)) : 1;
    const ny = (v.y - box.min.y) / size.y; // 0 bottom .. 1 top
    const nz = (v.z - box.min.z) / size.z; // 0 back .. 1 front
    const nx = (v.x - center.x) / (size.x / 2); // -1 left .. 1 right
    // Volume on top, rising towards the front into the quiff, the same on
    // both sides so the hairline stays level. Starts above the hair's lower edge, so the edge stays on the head.
    const top = smoothstep(0.55, 1, ny);
    const frontness = smoothstep(0.35, 1, nz);
    const front = 0.3 + 0.7 * frontness;
    v.y += size.y * HAIR.lift * top * top * front;
    v.z += size.z * HAIR.sweep * top * smoothstep(0.5, 1, nz);
    // Faded sides: pull the side and back hair in tight, so the top stands
    // out as a block above them.
    const side = smoothstep(0.35, 0.8, Math.abs(nx)) * (1 - smoothstep(0.62, 0.8, ny));
    v.x -= (v.x - center.x) * HAIR.fade * side;
    v.lerpVectors(original, v, free);
    v.applyMatrix4(toLocal);
    position.setXYZ(i, v.x, v.y, v.z);
    // One brown all over, so no line shows where the sides meet the top.
    coords.set([nx, ny, nz, 0], i * 4);
    c.copy(topColor);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  // The model's hair edge stands off the forehead; pull the lower edge onto
  // the head, easing off further up so the quiff keeps its volume. The edge
  // goes slightly into the skin, so its rim is hidden and the hairline is a
  // clean line with no dark seam.
  if (headPoints.length) {
    const gap = -0.03; // negative: just under the skin
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(hair.matrixWorld);
      let best = Infinity;
      let nearest = 0;
      for (let j = 0; j < headPoints.length; j++) {
        const d = headPoints[j].distanceToSquared(v);
        if (d < best) {
          best = d;
          nearest = j;
        }
      }
      const pull = 1 - smoothstep(0.3, 1.0, Math.sqrt(best));
      if (pull <= 0) continue;
      // Height above the skin, along the head's surface direction.
      const n = headNormals[nearest];
      const height = v.clone().sub(headPoints[nearest]).dot(n);
      if (height <= gap) continue; // already under the skin
      v.addScaledVector(n, (gap - height) * pull).applyMatrix4(toLocal);
      position.setXYZ(i, v.x, v.y, v.z);
    }
  }
  levelHairline(hair, face);
  position.needsUpdate = true;
  hair.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  hair.geometry.setAttribute("hairCoord", new THREE.BufferAttribute(coords, 4));
  hair.geometry.computeVertexNormals();
  roundHairNormals(hair, box, size);
  // The quiff would shadow the hair under it, reading as a dark gap.
  hair.receiveShadow = false;
  hair.geometry.computeBoundingSphere();
  const material = hair.material as THREE.MeshStandardMaterial;
  material.vertexColors = true;
  material.color.set("#ffffff");
  material.needsUpdate = true;
  combHair(hair);
};

// The model's hairline is lopsided: higher over one side of the forehead,
// where the top of the face shows a gap into the hair. Level it: across the
// front, bring each side's hair edge down to the lower of the two sides, and
// always just below the top of the forehead so the two overlap.
const levelHairline = (hair: THREE.Mesh, face: THREE.Mesh | undefined) => {
  const position = hair.geometry.getAttribute("position") as THREE.BufferAttribute;
  const facePos = face?.geometry?.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!face || !facePos) return;
  const step = 0.2; // width of each slice across the forehead
  const maxDrop = 0.2; // the model is off by about 0.1-0.15; never move more than this
  const minZ = 0.35; // only the front of the head
  const toLocal = new THREE.Matrix4().copy(hair.matrixWorld).invert();
  const v = new THREE.Vector3();
  const points: THREE.Vector3[] = [];
  const lowest = new Map<number, number>();
  for (let i = 0; i < position.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(hair.matrixWorld);
    points.push(p);
    if (p.z < minZ) continue;
    const k = Math.round(p.x / step);
    lowest.set(k, Math.min(lowest.get(k) ?? Infinity, p.y));
  }
  const faceTop = new Map<number, number>();
  for (let i = 0; i < facePos.count; i++) {
    v.fromBufferAttribute(facePos, i).applyMatrix4(face.matrixWorld);
    if (v.z < minZ) continue;
    const k = Math.round(v.x / step);
    faceTop.set(k, Math.max(faceTop.get(k) ?? -Infinity, v.y));
  }
  // Slices with no real edge point (only hair higher up) give no hairline.
  for (const [k, y] of [...lowest]) {
    if (y > (faceTop.get(k) ?? 14) + 0.3) lowest.delete(k);
  }
  // How far each slice's edge has to come down.
  const drop = new Map<number, number>();
  for (const [k, y] of lowest) {
    const target = Math.min(y, lowest.get(-k) ?? y, (faceTop.get(k) ?? Infinity) - 0.04);
    drop.set(k, Math.min(maxDrop, y - target));
  }
  const at = (map: Map<number, number>, x: number) => {
    const f = x / step;
    const k0 = Math.floor(f);
    const t = f - k0;
    const a = map.get(k0);
    const b = map.get(k0 + 1);
    if (a === undefined) return b ?? 0;
    if (b === undefined) return a;
    return a + (b - a) * t;
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.z < minZ) continue;
    const d = at(drop, p.x);
    if (d <= 0) continue;
    // Move the edge fully, easing off over the hair above it.
    const above = p.y - at(lowest, p.x);
    if (above > 0.45) continue; // well above the hairline: leave the shape alone
    p.y -= d * (1 - smoothstep(0, 0.45, Math.max(above, 0))) * smoothstep(minZ, minZ + 0.15, p.z);
    p.applyMatrix4(toLocal);
    position.setXYZ(i, p.x, p.y, p.z);
  }
};

// Shade the hair as one rounded shape: bend each normal towards pointing
// straight out from the head. Otherwise the lower front edge faces down and
// renders as a dark band that looks like a gap above the forehead.
const roundHairNormals = (hair: THREE.Mesh, box: THREE.Box3, size: THREE.Vector3) => {
  const position = hair.geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = hair.geometry.getAttribute("normal") as THREE.BufferAttribute;
  const toWorldNormal = new THREE.Matrix3().getNormalMatrix(hair.matrixWorld);
  const toLocalNormal = new THREE.Matrix3().setFromMatrix4(hair.matrixWorld).transpose();
  const head = box.getCenter(new THREE.Vector3());
  head.y = box.min.y + size.y * 0.15; // middle of the skull, below the hair
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(hair.matrixWorld);
    out.copy(p).sub(head).normalize();
    n.fromBufferAttribute(normal, i).applyMatrix3(toWorldNormal).normalize();
    if (n.dot(out) < 0) n.negate();
    n.lerp(out, 0.7).normalize().applyMatrix3(toLocalNormal).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  normal.needsUpdate = true;
};

// Combed texture: fine light and dark grooves on top, running back from the
// quiff and leaning to one side, fading out on the sides. Drawn in the hair's
// shader from each point's position on the head, so it needs no texture.
const combHair = (hair: THREE.Mesh) => {
  const material = hair.material as THREE.MeshStandardMaterial;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec4 hairCoord;\nvarying vec4 vHair;"
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHair = hairCoord;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vHair;")
      // The inside of the hair shows under the front edge; with no light
      // reaching it, it renders as a dark gap. Give it a soft brown fill.
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\nif ( !gl_FrontFacing ) totalEmissiveRadiance += diffuseColor.rgb * 0.2;"
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float bend = sin(vHair.z * 5.0 + vHair.x * 3.0) * 0.12;
        float a = sin((vHair.x + 0.25 * vHair.z + bend) * 70.0);
        float b = sin((vHair.x + 0.3 * vHair.z + bend * 1.6) * 157.0 + 1.7);
        float c = sin((vHair.x + 0.2 * vHair.z - bend) * 31.0 + 0.6);
        float comb = 0.86 + 0.06 * a + 0.05 * b + 0.04 * c;
        diffuseColor.rgb *= comb;`
      );
  };
  material.needsUpdate = true;
};

// Rosy nose tip, painted onto the face (in the face's own coordinates: nose
// tip about y 13.0, front is +z).
const NOSE = { color: "#e98f80", y: 12.98, radius: 0.2 };

const styleFace = (character: THREE.Object3D) => {
  const face = character.getObjectByName("Plane007") as THREE.Mesh | undefined;
  const position = face?.geometry?.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!face || !position) return;
  const skin = (face.material as THREE.MeshStandardMaterial).color.clone();
  const nose = new THREE.Color(NOSE.color);
  // Nose tip: the frontmost point near the middle at nose height.
  let tipZ = -Infinity;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i)) < 0.1 && Math.abs(position.getY(i) - NOSE.y) < 0.15) {
      tipZ = Math.max(tipZ, position.getZ(i));
    }
  }
  if (tipZ === -Infinity) return;
  const colors = new Float32Array(position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const d = Math.hypot(position.getX(i), position.getY(i) - NOSE.y, (position.getZ(i) - tipZ) * 1.5);
    c.copy(skin).lerp(nose, (1 - smoothstep(NOSE.radius * 0.4, NOSE.radius, d)) * 0.85);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  face.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = face.material as THREE.MeshStandardMaterial;
  material.vertexColors = true;
  material.color.set("#ffffff");
  material.needsUpdate = true;
};

// Round black glasses built from simple shapes, sized and placed from the
// eyes, and attached to the head so they move with it.
const GLASSES = { color: "#141414", radius: 0.34, tube: 0.05 };

const addGlasses = (character: THREE.Object3D) => {
  const eyes = character.getObjectByName("EYEs001");
  const hair = character.getObjectByName("hair");
  const head = hair?.parent;
  if (!eyes || !head) return;
  character.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(eyes);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const eyeX = size.x * 0.27; // each eye's centre, from the middle
  const z = box.max.z + GLASSES.tube * 1.5;
  const material = new THREE.MeshStandardMaterial({
    color: GLASSES.color,
    roughness: 0.25,
    metalness: 0.1,
  });
  const glasses = new THREE.Group();
  const ring = new THREE.TorusGeometry(GLASSES.radius, GLASSES.tube, 16, 48);
  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(ring, material);
    rim.position.set(center.x + side * eyeX, center.y, z);
    rim.scale.set(1, 0.92, 1.4);
    glasses.add(rim);
    // Arm: from the outer edge of the rim back towards the ear.
    const start = new THREE.Vector3(center.x + side * (eyeX + GLASSES.radius), center.y + 0.05, z - 0.02);
    const end = new THREE.Vector3(center.x + side * (size.x / 2 + 0.38), center.y + 0.08, box.min.z - 0.75);
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(GLASSES.tube * 0.7, GLASSES.tube * 0.7, start.distanceTo(end), 8),
      material
    );
    arm.position.copy(start).add(end).multiplyScalar(0.5);
    arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    glasses.add(arm);
  }
  // Bridge over the nose.
  const gapX = eyeX - GLASSES.radius;
  const bridge = new THREE.Mesh(
    new THREE.TorusGeometry(gapX + GLASSES.tube, GLASSES.tube * 0.8, 8, 16, Math.PI),
    material
  );
  bridge.position.set(center.x, center.y + 0.04, z + 0.02);
  glasses.add(bridge);
  glasses.traverse((o) => {
    o.castShadow = true;
  });
  // Built in world space; re-express it in the head's space and attach.
  glasses.applyMatrix4(new THREE.Matrix4().copy(head.matrixWorld).invert());
  head.add(glasses);
};

const setCharacter = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
) => {
  const loader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath("/draco/");
  loader.setDRACOLoader(dracoLoader);

  const loadCharacter = () => {
    return new Promise<GLTF | null>(async (resolve, reject) => {
      try {
        const encryptedBlob = await decryptFile(
          "/models/character.enc",
          "Character3D#@"
        );
        const blobUrl = URL.createObjectURL(new Blob([encryptedBlob]));

        let character: THREE.Object3D;
        loader.load(
          blobUrl,
          async (gltf) => {
            character = gltf.scene;
            await renderer.compileAsync(character, camera, scene);
            character.traverse((child: any) => {
              if (child.isMesh) {
                const mesh = child as THREE.Mesh;
                child.castShadow = true;
                child.receiveShadow = true;
                mesh.frustumCulled = true;
                applyOutfit(mesh);
                applySmile(mesh);
                slimJaw(mesh);
              }
            });
            styleHair(character);
            styleFace(character);
            addGlasses(character);
            resolve(gltf);
            setCharTimeline(character, camera);
            setAllTimeline();
            character!.getObjectByName("footR")!.position.y = 3.36;
            character!.getObjectByName("footL")!.position.y = 3.36;
            dracoLoader.dispose();
          },
          undefined,
          (error) => {
            console.error("Error loading GLTF model:", error);
            reject(error);
          }
        );
      } catch (err) {
        reject(err);
        console.error(err);
      }
    });
  };

  return { loadCharacter };
};

export default setCharacter;

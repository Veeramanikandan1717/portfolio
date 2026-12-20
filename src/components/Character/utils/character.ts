import * as THREE from "three";
import { DRACOLoader, GLTF, GLTFLoader } from "three-stdlib";
import { setCharTimeline, setAllTimeline } from "../../utils/GsapScroll";
import { decryptFile } from "./decrypt";

// The clothes share one grey material in the model; give each part its own colour.
// Keys are mesh names with dots removed (three.js strips them when loading).
type Style = { color: string; roughness: number };
const SKIN: Style = { color: "#b87a55", roughness: 0.6 }; // warm brown skin
const OUTFIT: Record<string, Style> = {
  Plane007: SKIN, // face
  Ear001: SKIN,
  Hand: SKIN,
  BODYSHIRT: { color: "#232327", roughness: 0.85 }, // black shirt
  Neck: { color: "#111113", roughness: 0.8 }, // black collar
  Pant: { color: "#18181b", roughness: 0.9 }, // black jeans
  Shoe: { color: "#f4f4f4", roughness: 0.6 }, // white sneakers
  Sole: { color: "#e2e2e2", roughness: 0.7 }, // white soles
  hair: { color: "#5a3420", roughness: 0.7 }, // brown (shaded per vertex in styleHair)
  Eyebrow: { color: "#2a1912", roughness: 0.7 }, // matching brows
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

// Short textured quiff with faded sides: volume on top rising at the front
// and swept back, sides pulled in tight. Worked out in world space from the
// hair's bounds, then written back into the hair mesh.
const HAIR = {
  lift: 0.2, // height of the quiff
  sweep: 0.08, // how far the front pushes forward
  fade: 0.22, // how tight the sides are
  top: "#5a3420", // brown on top
  fadeColor: "#6e4a36", // lighter, skin-toned brown on the faded sides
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
  const fadeColor = new THREE.Color(HAIR.fadeColor);
  const colors = new Float32Array(position.count * 3);
  const coords = new Float32Array(position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(hair.matrixWorld);
    const ny = (v.y - box.min.y) / size.y; // 0 bottom .. 1 top
    const nz = (v.z - box.min.z) / size.z; // 0 back .. 1 front
    const nx = (v.x - center.x) / (size.x / 2); // -1 left .. 1 right
    // Volume on top, rising towards the front into the quiff.
    const top = smoothstep(0.45, 1, ny);
    const front = 0.3 + 0.7 * smoothstep(0.35, 1, nz);
    v.y += size.y * HAIR.lift * top * top * front;
    v.z += size.z * HAIR.sweep * top * smoothstep(0.5, 1, nz);
    // Faded sides: pull the lower side and back hair in towards the head.
    const side = smoothstep(0.45, 1, Math.abs(nx)) * (1 - smoothstep(0.5, 0.8, ny));
    v.x -= (v.x - center.x) * HAIR.fade * side;
    v.applyMatrix4(toLocal);
    position.setXYZ(i, v.x, v.y, v.z);
    coords.set([nx, ny, nz], i * 3);
    // Colour: brown on top, lighter where the sides fade out.
    const faded = Math.max(side, 1 - smoothstep(0.3, 0.6, ny));
    c.copy(topColor).lerp(fadeColor, faded);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  position.needsUpdate = true;
  hair.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  hair.geometry.setAttribute("hairCoord", new THREE.BufferAttribute(coords, 3));
  hair.geometry.computeVertexNormals();
  hair.geometry.computeBoundingSphere();
  const material = hair.material as THREE.MeshStandardMaterial;
  material.vertexColors = true;
  material.color.set("#ffffff");
  material.needsUpdate = true;
  combHair(hair);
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
        "#include <common>\nattribute vec3 hairCoord;\nvarying vec3 vHair;"
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHair = hairCoord;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHair;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float bend = sin(vHair.z * 5.0 + vHair.x * 3.0) * 0.12;
        float a = sin((vHair.x + 0.25 * vHair.z + bend) * 70.0);
        float b = sin((vHair.x + 0.3 * vHair.z + bend * 1.6) * 157.0 + 1.7);
        float c = sin((vHair.x + 0.2 * vHair.z - bend) * 31.0 + 0.6);
        float comb = 0.86 + 0.06 * a + 0.05 * b + 0.04 * c;
        float onTop = smoothstep(0.55, 0.8, vHair.y);
        diffuseColor.rgb *= mix(1.0, comb, onTop);`
      );
  };
  material.needsUpdate = true;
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

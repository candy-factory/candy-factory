import * as THREE from "https://esm.sh/three";
import { GLTFLoader } from "https://esm.sh/three/examples/jsm/loaders/GLTFLoader.js";
import { gsap } from "https://esm.sh/gsap";

// =====================================================
// 場景
// =====================================================
const canvas = document.querySelector("#webgl-break");
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(0, 0, 6);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);

scene.add(new THREE.AmbientLight(0xffffff, 1.2));

const gltfLoader = new GLTFLoader();

// -----------------------------------------
// 安全 backBuffer（避免 shader 中讀取 null）
// -----------------------------------------
const backBufferTex = new THREE.DataTexture(
  new Uint8Array([0, 0, 0, 255]), // 黑色 1x1
  1,
  1,
  THREE.RGBAFormat
);
backBufferTex.needsUpdate = true;

// =====================================================
// ★★ 第二顆「深紅情緒系」 Shader 整合 ★★
// =====================================================
const bubbleMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: {
    uTime: { value: 0 },
    uIor: { value: 1.45 },
    uNoiseScale: { value: 3.0 },
    uEmissionStrength: { value: 18.4 },

    uBaseColor: { value: new THREE.Color(0.52, 0.0314, 0.0941) },
    uBandColor1: { value: new THREE.Color(0.2392, 0.0314, 0.0941) },
    uBandColor2: { value: new THREE.Color(1.0, 0.5608, 0.3255) },
    uBandColor3: { value: new THREE.Color(0.1059, 0.0314, 0.1608) },

    uOpacity: { value: 0.9 },
    uBackBuffer: { value: backBufferTex },

    uSpecShift: { value: 0.0 },
  },

  vertexShader: `
    varying vec3 vPos;
    varying vec3 vNormal;

    void main() {
      vPos = position;
      vNormal = normalMatrix * normal;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: `
precision mediump float;

varying vec3 vPos;
varying vec3 vNormal;

uniform sampler2D uBackBuffer;
uniform float uOpacity;
uniform float uTime;
uniform vec3 uBaseColor;

uniform vec3 uBandColor1;
uniform vec3 uBandColor2;
uniform vec3 uBandColor3;

uniform float uSpecShift;

// ---------------------------------------------------
// noise
// ---------------------------------------------------
float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 p){
  vec3 i = floor(p);
  vec3 f = fract(p);

  f = f*f*(3.0 - 2.0*f);

  float n000 = hash(i + vec3(0.0,0.0,0.0));
  float n100 = hash(i + vec3(1.0,0.0,0.0));
  float n010 = hash(i + vec3(0.0,1.0,0.0));
  float n110 = hash(i + vec3(1.0,1.0,0.0));
  float n001 = hash(i + vec3(0.0,0.0,1.0));
  float n101 = hash(i + vec3(1.0,0.0,1.0));
  float n011 = hash(i + vec3(0.0,1.0,1.0));
  float n111 = hash(i + vec3(1.0,1.0,1.0));

  return mix(
    mix(mix(n000, n100, f.x),
        mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x),
        mix(n011, n111, f.x), f.y), f.z
  );
}

float fbm(vec3 p){
  float v = 0.0;
  float a = 0.55;
  for(int i=0; i<4; i++){
    v += noise(p) * a;
    p *= 2.0;
    a *= 0.5;
  }
  return v;
}

void main() {
    vec3 V = normalize(vPos);
    vec3 N = normalize(vNormal);

    float facetSteps = 20.0;
    vec3 Nf = normalize(floor(N * facetSteps) / facetSteps);

    float thickness = length(vPos);
    float depth01   = clamp((thickness - 0.18) / 1.45, 0.0, 1.0);
    float thinMask  = 1.0 - depth01;

    vec3 bodyBase = uBaseColor;
    vec3 absorb = exp(-thickness * vec3(1.2, 1.0, 0.8));
    vec3 bodyColor = bodyBase * absorb * 0.55;

    // ===== 折射 =====
    const float iorR = 1.02;
    const float iorG = 1.03;
    const float iorB = 1.05;

    vec3 refrR = refract(V, Nf, 1.0 / iorR);
    vec3 refrG = refract(V, Nf, 1.0 / iorG);
    vec3 refrB = refract(V, Nf, 1.0 / iorB);

    vec2 uvR = refrR.xy * 0.5 + 0.5;
    vec2 uvG = refrG.xy * 0.5 + 0.5;
    vec2 uvB = refrB.xy * 0.5 + 0.5;

    vec3 refrSample = vec3(
      texture2D(uBackBuffer, uvR).r,
      texture2D(uBackBuffer, uvG).g,
      texture2D(uBackBuffer, uvB).b
    );

    vec3 refrColor = refrSample *
      vec3(0.1216, 0.1882, 0.6706) *
      thinMask * 0.65;

    // ===== 光帶 =====
    vec3 lightDir = normalize(vec3(-0.4, 0.6, 0.3));
    float facingLight = max(dot(Nf, lightDir), 0.0);
    float facingCam   = max(dot(Nf, V), 0.0);
    float fres = 1.0 - dot(Nf, V);

    float bandArea  = smoothstep(0.15, 0.7, facingLight);
    float bandDepth = smoothstep(0.3, 1.5, thickness);

    float ring =
        smoothstep(0.22, 0.32, fres) *
        (1.0 - smoothstep(0.55, 0.65, fres));

    float bandMask = bandArea * bandDepth * ring * facingLight * facingCam;

    vec3 pinkBand = uBandColor1 * bandMask * 0.78;

    float ring2 =
        smoothstep(0.17, 0.23, fres) *
        (1.0 - smoothstep(0.42, 0.50, fres));

    float bandMask2 =
        ring2 * bandDepth * facingLight * facingCam * 0.9;

    vec3 pinkBand2 = uBandColor2 * bandMask2 * 0.90;

    float ring3 =
        smoothstep(0.10, 0.18, fres) *
        (1.0 - smoothstep(0.38, 0.48, fres));

    float bandMask3 =
        ring3 * bandDepth * facingLight * facingCam * 0.8;

    vec3 deepBlueBand = uBandColor3 * bandMask3 * 0.75;

    // ===== Rim（更強立體感）=====
    float rimMask = pow(fres, 2.5);
    vec3 rimBlue = vec3(1.0, 0.1490, 0.2392) * rimMask * 0.1;

    // ===== Specular 高光 =====
    vec3 L = normalize(vec3(0.5, 0.5 + uSpecShift, 0.8));
    vec3 H = normalize(L + (-V));
    float spec = pow(max(dot(Nf, H), 0.0), 70.0);

    vec3 specColor = vec3(1.0, 0.529, 0.2) * spec * 0.9;

    // ===== 噪波 =====
    float n = fbm(vPos * 3.0 + uTime * 0.2);
    float noiseMask =
      thinMask *
      smoothstep(0.3, 0.9, thickness) *
      smoothstep(0.2, 0.5, fres);

    vec3 noiseColor = vec3(0.1, 0.25, 0.45) * n * noiseMask * 0.9;

    // ===== Final =====
    vec3 finalColor =
      bodyColor +
      refrColor +
      rimBlue +
      pinkBand +
      pinkBand2 +
      deepBlueBand +
      specColor +
      noiseColor;

    finalColor *= 0.95;

    gl_FragColor = vec4(finalColor, uOpacity);
}
  `,
});

// =====================================================
// flare 光
// =====================================================
const starFlareMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: {
    uOpacity: { value: 0.0 },
  },
  vertexShader: `
    varying float vDepth;
    void main() {
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vDepth = -mvPos.z;
      gl_PointSize = 60.0 * (1.0 / vDepth);
      gl_Position = projectionMatrix * mvPos;
    }
  `,
  fragmentShader: `
    uniform float uOpacity;
    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float dist = length(uv);

      float flare =
          exp(-abs(uv.x) * 18.0) +
          exp(-abs(uv.y) * 18.0);

      float halo = smoothstep(0.35, 0.0, dist);
      float final = (flare + halo) * uOpacity;

      if(final < 0.02) discard;

      gl_FragColor = vec4(vec3(final), final);
    }
  `,
});

// =====================================================
// 模型 & 狀態
// =====================================================
let candyMesh = null;
let smileModel = null;
let stage = 0;

// =====================================================
// 讀糖果模型
// =====================================================
gltfLoader.load("../assets/models/upset.glb", (gltf) => {
  const candy = gltf.scene;

  candy.scale.set(1.2, 1.2, 1.2);
  candy.rotation.set(
    THREE.MathUtils.degToRad(240),
    THREE.MathUtils.degToRad(10),
    THREE.MathUtils.degToRad(0)
  );

  candy.traverse((child) => {
    if (child.isMesh) child.material = bubbleMaterial.clone();
  });

  candyMesh = candy.getObjectByProperty("isMesh", true);
  scene.add(candy);
});

// =====================================================
// 讀 smile（同 shader）
// =====================================================
gltfLoader.load("../assets/models/smile.glb", (gltf) => {
  smileModel = gltf.scene;
  smileModel.scale.set(1.2, 1.2, 1.2);
  smileModel.visible = false;

  smileModel.traverse((child) => {
    if (child.isMesh) {
      child.material = bubbleMaterial.clone();
    }
  });

  scene.add(smileModel);
});

// =====================================================
// flare
// =====================================================
function spawnOneFlare() {
  if (!smileModel) return;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));

  const mat = starFlareMaterial.clone();
  mat.uniforms = { uOpacity: { value: 0.0 } };

  const flare = new THREE.Points(geo, mat);

  const r = 0.8 + Math.random() * 0.6;
  const angle = Math.random() * Math.PI * 2;

  flare.position.set(
    Math.cos(angle) * r,
    (Math.random() - 0.5) * 1.0,
    Math.sin(angle) * r
  );

  smileModel.add(flare);

  gsap.to(mat.uniforms.uOpacity, {
    value: 1,
    duration: 0.25 + Math.random() * 0.2,
    yoyo: true,
    repeat: 1,
    ease: "sine.inOut",
    onComplete: () => {
      smileModel.remove(flare);
      flare.geometry.dispose();
      flare.material.dispose();
    },
  });
}

function randomFlareLoop() {
  const delay = 0.1 + Math.random() * 0.6;
  setTimeout(() => {
    spawnOneFlare();
    if (stage === 1) randomFlareLoop();
  }, delay * 1000);
}

// =====================================================
// 糖果爆炸
// =====================================================
function explodeCandy() {
  if (clickHint) {
  gsap.to(clickHint, {
    opacity: 0,
    duration: 0.5,
    ease: "power2.out",
  });
}
  if (!candyMesh) return;

  const hint = document.getElementById("continueHint");

  if (stage !== 0) return;

  candyMesh.parent.visible = false;

  const geometry = candyMesh.geometry.clone();
  geometry.applyMatrix4(candyMesh.matrixWorld);

  const material = new THREE.PointsMaterial({
    size: 0.03,
    color: "#d62839",
    transparent: true,
    opacity: 1,
  });

  const points = new THREE.Points(geometry, material);
  scene.add(points);

  const pos = geometry.attributes.position;
  const count = pos.count;

  const start = new Float32Array(pos.array);
  const end = new Float32Array(pos.array.length);

  for (let i = 0; i < count; i++) {
    end[i * 3 + 0] = start[i * 3 + 0] + (Math.random() - 0.5) * 2.5;
    end[i * 3 + 1] = start[i * 3 + 1] + (Math.random() - 0.5) * 2.5;
    end[i * 3 + 2] = start[i * 3 + 2] + (Math.random() - 0.5) * 2.5;
  }

  let t = { value: 0 };

  gsap.to(t, {
    value: 1,
    duration: 1,
    ease: "power2.out",
    onUpdate: () => {
      for (let i = 0; i < count; i++) {
        pos.array[i * 3 + 0] =
          start[i * 3 + 0] * (1 - t.value) + end[i * 3 + 0] * t.value;
        pos.array[i * 3 + 1] =
          start[i * 3 + 1] * (1 - t.value) + end[i * 3 + 1] * t.value;
        pos.array[i * 3 + 2] =
          start[i * 3 + 2] * (1 - t.value) + end[i * 3 + 2] * t.value;
      }
      pos.needsUpdate = true;
    },
    onComplete: () => {
      gsap.to(material, {
        opacity: 0,
        duration: 0.5,
        onComplete: () => {
          scene.remove(points);
          showSmile();
        },
      });
    },
  });
}

// =====================================================
// 顯示微笑
// =====================================================
function showSmile() {
  const hint = document.getElementById("continueHint");

  smileModel.visible = true;
  smileModel.rotation.set(
    THREE.MathUtils.degToRad(-15),
    THREE.MathUtils.degToRad(165),
    THREE.MathUtils.degToRad(5)
  );
  smileModel.scale.set(0.01, 0.01, 0.01);

  gsap.to(smileModel.scale, {
    x: 1.2,
    y: 1.2,
    z: 1.2,
    duration: 0.6,
    ease: "elastic.out(1,0.5)",
    onComplete: () => {
      stage = 1;
      randomFlareLoop();

      gsap.to(hint, { opacity: 1, duration: 0.8 });
    },
  });
}

// =====================================================
// 第二階段：微笑移左 + 文字淡入
// =====================================================
function moveSmileLeftAndShowText() {
  const soul = document.getElementById("soulText");
  const back = document.getElementById("backArea");

  gsap.to(smileModel.position, {
    x: -2.2,
    duration: 1.2,
    ease: "power2.out",
  });

  gsap.to(soul, {
    opacity: 1,
    duration: 1.2,
    ease: "power2.out",
  });

  gsap.to(back, {
    opacity: 1,
    duration: 1.2,
    delay: 0.3,
    ease: "power2.out",
    onComplete: () => {
      back.classList.add("show");
    },
  });
}

// =====================================================
// 點擊事件
// =====================================================
window.addEventListener("pointerdown", () => {
  const hint = document.getElementById("continueHint");

  if (stage === 0) {
    explodeCandy();
    return;
  }

  if (stage === 1) {
    stage = 2;

    gsap.to(hint, {
      opacity: 0,
      duration: 0.5,
      ease: "power2.out",
    });

    moveSmileLeftAndShowText();
    return;
  }
});

// =====================================================
// 返回上一頁
// =====================================================
document.getElementById("backButton").addEventListener("click", () => {
  const pageWrap = document.getElementById("pageWrap");
  gsap.to(pageWrap, {
    y: "-100%",
    duration: 1.0,
    ease: "power2.inOut",
    onComplete: () => {
      setTimeout(() => {
        window.location.href = "shop.html";
      }, 200);
    },
  });
});
const clickHint = document.getElementById("clickCandyHint");

// 初始顯示「點擊糖果」
gsap.to(clickHint, {
  opacity: 1,
  duration: 1.0,
  ease: "power2.out",
});

// =====================================================
// 動畫
// =====================================================
function animate() {
  requestAnimationFrame(animate);

  const t = performance.now() * 0.001;

  scene.traverse((obj) => {
    if (obj.material?.uniforms?.uTime) {
      obj.material.uniforms.uTime.value = t;
    }
  });

  renderer.render(scene, camera);
}
animate();

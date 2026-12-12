import * as THREE from 'three';

const LIGHTING_PRESETS = {
  golden: {
    name: 'Golden Hour Fjord',
    bgColor: 0xd9c2a3,
    fogColor: 0xdec4a0,
    fogDensity: 0.0042,
    underwaterFogColor: 0x103542,
    underwaterFogDensity: 0.022,
    sunDir: new THREE.Vector3(-0.18, 0.21, -0.96).normalize(),
    sunColor: 0xffd39a,
    sunIntensity: 3.15,
    hemiSky: 0xffe8cc,
    hemiGround: 0x525d64,
    hemiIntensity: 1.12,
    rimColor: 0xffdfba,
    rimIntensity: 1.12,
    underColor: 0xaabac2,
    underIntensity: 0.44,
    skyTop: new THREE.Color(0x2d4868),
    skyMid: new THREE.Color(0xd5a97e),
    skyHorizon: new THREE.Color(0xffe1b0),
    sunDiscColor: new THREE.Color(0xfff5dc),
    waterDeep: new THREE.Color(0x0d212b),
    waterShallow: new THREE.Color(0x1f4754),
    waterSpecColor: new THREE.Color(0xffdfa6),
    mountainNear: new THREE.Color(0x1d2b24),
    mountainMid: new THREE.Color(0x3a423e),
    mountainFar: new THREE.Color(0x7c7166),
    exposure: 1.08,
    showFjord: true,
  },
  daylight: {
    name: 'Pacific Daylight',
    bgColor: 0xbfd9ea,
    fogColor: 0xc9dfee,
    fogDensity: 0.0028,
    underwaterFogColor: 0x124758,
    underwaterFogDensity: 0.018,
    sunDir: new THREE.Vector3(0.55, 0.72, 0.42).normalize(),
    sunColor: 0xfff8ec,
    sunIntensity: 2.75,
    hemiSky: 0xdcf0ff,
    hemiGround: 0x586870,
    hemiIntensity: 1.15,
    rimColor: 0xb8dcff,
    rimIntensity: 0.55,
    underColor: 0xb4c6cf,
    underIntensity: 0.48,
    skyTop: new THREE.Color(0x2e6ea6),
    skyMid: new THREE.Color(0x88bce0),
    skyHorizon: new THREE.Color(0xdfeef7),
    sunDiscColor: new THREE.Color(0xffffff),
    waterDeep: new THREE.Color(0x0b354d),
    waterShallow: new THREE.Color(0x216b7d),
    waterSpecColor: new THREE.Color(0xfff7e6),
    mountainNear: new THREE.Color(0x213b31),
    mountainMid: new THREE.Color(0x45605a),
    mountainFar: new THREE.Color(0x7e99a3),
    exposure: 1.02,
    showFjord: true,
  },
  studio: {
    name: 'Blueprint Studio',
    bgColor: 0xe6edf2,
    fogColor: 0xe6edf2,
    fogDensity: 0.0012,
    underwaterFogColor: 0xd9e6ef,
    underwaterFogDensity: 0.003,
    sunDir: new THREE.Vector3(0.6, 0.85, 0.55).normalize(),
    sunColor: 0xffffff,
    sunIntensity: 2.25,
    hemiSky: 0xffffff,
    hemiGround: 0xaabcc8,
    hemiIntensity: 1.35,
    rimColor: 0xc4ddf0,
    rimIntensity: 0.75,
    underColor: 0xd0dce3,
    underIntensity: 0.55,
    skyTop: new THREE.Color(0xd2e1ec),
    skyMid: new THREE.Color(0xe6eef4),
    skyHorizon: new THREE.Color(0xf4f7f9),
    sunDiscColor: new THREE.Color(0xffffff),
    waterDeep: new THREE.Color(0x3a7ca5),
    waterShallow: new THREE.Color(0x63a6c2),
    waterSpecColor: new THREE.Color(0xffffff),
    mountainNear: new THREE.Color(0x9bb0be),
    mountainMid: new THREE.Color(0xb8c8d2),
    mountainFar: new THREE.Color(0xd1dce3),
    exposure: 1.0,
    showFjord: false,
  },
};

function createSkyDome(preset) {
  const geo = new THREE.SphereGeometry(320, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: preset.skyTop.clone() },
      uMidColor: { value: preset.skyMid.clone() },
      uHorizonColor: { value: preset.skyHorizon.clone() },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunDiscColor.clone() },
      uTime: { value: 0 },
      uCloudOpacity: { value: 0.22 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      uniform float uCloudOpacity;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.25, 1.0);

        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, max(h, 0.0)));
        col = mix(col, uTopColor, smoothstep(0.22, 0.85, max(h, 0.0)));

        // Below horizon water-mist bounce
        if (h < 0.0) {
          col = mix(uHorizonColor, uTopColor * 0.45, smoothstep(0.0, -0.22, h));
        }

        // Atmospheric sun glow + crisp sun disc (balanced golden-hour bloom)
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float mieWide = pow(sunDot, 6.0) * 0.28;
        float mieTight = pow(sunDot, 48.0) * 0.48;
        float disc = smoothstep(0.9986, 0.9996, sunDot) * 1.65;
        col += uSunColor * (mieWide + mieTight + disc);

        // Soft Pacific coastal high clouds
        if (h > 0.03 && uCloudOpacity > 0.01) {
          vec2 uv = dir.xz / (h + 0.18) * 1.4 + vec2(uTime * 0.004, uTime * 0.0015);
          float c = fbm(uv);
          float cloudMask = smoothstep(0.50, 0.78, c) * smoothstep(0.03, 0.25, h) * (1.0 - smoothstep(0.65, 0.95, h));
          vec3 cloudCol = mix(uHorizonColor * 1.06, uSunColor, pow(sunDot, 3.0) * 0.55);
          col = mix(col, cloudCol, cloudMask * uCloudOpacity);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  return mesh;
}

function buildConvexCutoutUniforms(polys, fallbackRadius = 7.2, inset = 0.22) {
  // Pack up to 2 convex polygons × 12 edges each into vec3(nx, nz, dInset)
  const MAX_POLYS = 2;
  const MAX_EDGES = 12;
  const planes = [];
  for (let i = 0; i < MAX_POLYS * MAX_EDGES; i++) {
    planes.push(new THREE.Vector3(0, 0, 1e6));
  }

  let validPolys = Array.isArray(polys) ? polys.filter((p) => Array.isArray(p) && p.length >= 3) : [];
  if (validPolys.length === 0) {
    // Fallback: regular 12-gon matching D(k,m) apothem = fallbackRadius
    const r = fallbackRadius;
    const pts = [];
    for (let i = 0; i < 12; i++) {
      const ang = (i * Math.PI) / 6 + Math.PI / 12;
      const rr = r / Math.cos(Math.PI / 12);
      pts.push([Math.cos(ang) * rr, Math.sin(ang) * rr]);
    }
    validPolys = [pts];
  }

  const count = Math.min(MAX_POLYS, validPolys.length);
  const edgeCounts = new THREE.Vector2(0, 0);

  for (let pIdx = 0; pIdx < count; pIdx++) {
    const pts = validPolys[pIdx];
    const nEdges = Math.min(MAX_EDGES, pts.length);
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < nEdges; i++) {
      cx += pts[i][0];
      cz += pts[i][1];
    }
    cx /= nEdges;
    cz /= nEdges;

    let written = 0;
    for (let i = 0; i < nEdges; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % nEdges];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      let nx = dz / len;
      let nz = -dx / len;
      if ((a[0] - cx) * nx + (a[1] - cz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      const d = a[0] * nx + a[1] * nz - inset;
      planes[pIdx * MAX_EDGES + written].set(nx, nz, d);
      written++;
    }
    if (pIdx === 0) edgeCounts.x = written;
    else edgeCounts.y = written;
  }

  return { count, edgeCounts, planes };
}

function createCoastalWater(preset, waterlineY) {
  const geo = new THREE.CircleGeometry(295, 128);
  geo.rotateX(-Math.PI / 2);
  const initCutout = buildConvexCutoutUniforms(null, 7.2, 0.22);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.waterSpecColor.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uDeepColor: { value: preset.waterDeep.clone() },
      uShallowColor: { value: preset.waterShallow.clone() },
      uFogColor: { value: new THREE.Color(preset.fogColor) },
      uFogDensity: { value: preset.fogDensity },
      uHullRadius: { value: 7.2 },
      uPolyCount: { value: initCutout.count },
      uPolyEdgeCounts: { value: initCutout.edgeCounts },
      uPolyPlanes: { value: initCutout.planes },
      uCameraUnderwater: { value: 0.0 },
      uStudioMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vDist;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        float d = length(worldPos.xz);
        float swell = sin(worldPos.x * 0.28 + uTime * 1.1) * cos(worldPos.z * 0.24 - uTime * 0.85) * 0.035;
        swell += sin((worldPos.x - worldPos.z) * 0.65 + uTime * 1.6) * 0.015;
        // Calm right at the hull waterline so contact is crisp
        float hullCalm = smoothstep(4.5, 9.0, d);
        worldPos.y += swell * hullCalm;
        vWorldPos = worldPos.xyz;
        vDist = d;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyTop;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uHullRadius;
      uniform int uPolyCount;
      uniform vec2 uPolyEdgeCounts;
      uniform vec3 uPolyPlanes[24];
      uniform float uCameraUnderwater;
      uniform float uStudioMode;

      varying vec3 vWorldPos;
      varying float vDist;

      float waveHeight(vec2 p, float t) {
        float w = 0.0;
        w += sin(dot(p, vec2(0.85, 0.35)) + t * 1.35) * 0.045;
        w += sin(dot(p, vec2(-0.55, 0.92)) + t * 1.75) * 0.032;
        w += sin(dot(p, vec2(1.45, -1.10)) + t * 2.15) * 0.020;
        w += sin(dot(p, vec2(-2.25, -1.65)) - t * 2.65) * 0.011;
        w += sin(dot(p, vec2(3.8, 2.9)) + t * 3.1) * 0.0055;
        w += sin(dot(p, vec2(-5.4, 4.1)) - t * 3.8) * 0.0032;
        return w;
      }

      vec3 calcNormal(vec2 p, float t) {
        float eps = 0.08;
        float hL = waveHeight(p - vec2(eps, 0.0), t);
        float hR = waveHeight(p + vec2(eps, 0.0), t);
        float hD = waveHeight(p - vec2(0.0, eps), t);
        float hU = waveHeight(p + vec2(0.0, eps), t);
        return normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
      }

      // Signed distance to up to 2 convex hull footprints (negative = strictly inside hull -> dry!)
      float hullCutoutSD(vec2 p) {
        float bestSD = 1e5;
        int n0 = int(uPolyEdgeCounts.x + 0.5);
        if (uPolyCount >= 1 && n0 >= 3) {
          float sd0 = -1e5;
          for (int i = 0; i < 12; i++) {
            if (i >= n0) break;
            vec3 pl = uPolyPlanes[i];
            sd0 = max(sd0, dot(p, pl.xy) - pl.z);
          }
          bestSD = min(bestSD, sd0);
        }
        int n1 = int(uPolyEdgeCounts.y + 0.5);
        if (uPolyCount >= 2 && n1 >= 3) {
          float sd1 = -1e5;
          for (int i = 0; i < 12; i++) {
            if (i >= n1) break;
            vec3 pl = uPolyPlanes[12 + i];
            sd1 = max(sd1, dot(p, pl.xy) - pl.z);
          }
          bestSD = min(bestSD, sd1);
        }
        return bestSD;
      }

      void main() {
        // Keep interior chambers & dry hulls 100% dry while letting fjord waves flow freely around single or twin catamaran hulls!
        float hullSD = hullCutoutSD(vWorldPos.xz);
        if (hullSD < 0.0) {
          discard;
        }

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = calcNormal(vWorldPos.xz, uTime);
        vec3 L = normalize(uSunDir);

        // Gently attenuate distant micro-bump to prevent aliasing
        float distFade = 1.0 - smoothstep(25.0, 210.0, vDist);
        N = normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.35 + 0.65 * distFade));

        // Underwater underside view
        if (!gl_FrontFacing || uCameraUnderwater > 0.5) {
          vec3 Ndown = -N;
          float ndv = clamp(dot(Ndown, V), 0.0, 1.0);
          float snell = smoothstep(0.18, 0.72, ndv);
          vec3 underCol = mix(uDeepColor * 1.15, uSkyHorizon * 0.85, snell * 0.7);
          float caustic = pow(max(0.0, N.x * 2.8 + N.z * 2.8 + 0.5), 2.0) * 0.16;
          underCol += uSunColor * caustic;
          float alpha = mix(0.42, 0.24, snell);
          gl_FragColor = vec4(underCol, alpha);
          return;
        }

        // Above-water coastal fjord surface
        float NdotV = max(dot(N, V), 0.001);
        float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.2);

        vec3 R = reflect(-V, N);
        float rY = clamp(R.y, 0.0, 1.0);
        vec3 skyRefl = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.65, rY));

        // Darker reflection right around bunkhouse footprint (ambient occlusion silhouette)
        float hullAO = smoothstep(uHullRadius * 0.75, uHullRadius * 2.2, vDist);
        vec3 waterBase = mix(uShallowColor * 0.85, uDeepColor, smoothstep(6.0, 35.0, vDist));
        vec3 col = mix(waterBase, skyRefl, clamp(fresnel * 0.88 + 0.08, 0.0, 0.95));
        col *= mix(0.68, 1.0, hullAO);

        // Sparkling golden sun reflection path
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 180.0) * 2.4;
        float specBroad = pow(max(dot(N, H), 0.0), 22.0) * 0.38;
        col += uSunColor * (specTight + specBroad) * (0.4 + 0.6 * distFade);

        // Subtle coastal waterline contact ripple hugging every flat facet of single or twin hulls!
        float ringDist = abs(hullSD - 0.22);
        float foamNoise = 0.5 + 0.5 * sin(atan(vWorldPos.z, vWorldPos.x) * 18.0 + uTime * 2.1);
        float foam = smoothstep(0.48, 0.0, ringDist) * (0.18 + 0.14 * foamNoise) * (1.0 - uStudioMode * 0.6);
        col = mix(col, vec3(0.92, 0.95, 0.97), foam);

        // Exponential distance fog matching scene
        float camDist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Slight transparency near steep viewing angles so the submerged hull peeks through naturally
        float alpha = mix(0.84, 0.98, fresnel);
        if (uStudioMode > 0.5) {
          alpha = mix(0.48, 0.76, fresnel);
        }
        // Soft edge fade at outer horizon radius
        alpha *= 1.0 - smoothstep(235.0, 292.0, vDist);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = waterlineY;
  // Render water before transparent X-ray/ghosted SeaBricks (renderOrder 3..6)
  mesh.renderOrder = 0;
  return mesh;
}

function buildFjordRingMesh(radius, radialSegs, heightSegs, seed, heightScale, baseColor, ridgeColor, saddleAzimuth) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.06, 1, radialSegs, heightSegs, true);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cTmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const yNorm = pos.getY(i) + 0.5; // 0 at bottom, 1 at ridge crest
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);

    // Wide open coastal fjord channel behind bunkhouse & toward the sun (matching slide-04.png!)
    let dSun = angle - saddleAzimuth;
    while (dSun > Math.PI) dSun -= Math.PI * 2;
    while (dSun < -Math.PI) dSun += Math.PI * 2;
    const saddleDip = 1.0 - 0.90 * Math.exp(-(dSun * dSun) / 0.42);
    // Secondary open water channel opposite the sun for continuous coastal fjord feel
    let dOpp = angle - (saddleAzimuth + Math.PI);
    while (dOpp > Math.PI) dOpp -= Math.PI * 2;
    while (dOpp < -Math.PI) dOpp += Math.PI * 2;
    const oppDip = 1.0 - 0.72 * Math.exp(-(dOpp * dOpp) / 0.40);

    // Smooth rolling Pacific Northwest forested fjord walls
    const ridge =
      0.56 +
      0.18 * Math.sin(angle * 2.0 + seed) +
      0.14 * Math.cos(angle * 5.0 - seed * 1.1) +
      0.08 * Math.sin(angle * 9.0 + seed * 1.7) +
      0.04 * Math.cos(angle * 17.0 + seed * 0.6) +
      0.02 * Math.sin(angle * 29.0 - seed);

    const peakH = Math.max(1.2, ridge * heightScale * saddleDip * oppDip);
    // Natural concave-to-steep fjord slope profile
    const radialPull = (1.0 - yNorm) * (radius * 0.14);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);

    pos.setXYZ(
      i,
      x - dirX * radialPull,
      -1.2 + Math.pow(yNorm, 1.15) * peakH,
      z - dirZ * radialPull
    );

    // Subtle forest treeline + alpine ridge shading
    const snowHint = smoothstepJs(0.76, 1.0, yNorm) * smoothstepJs(heightScale * 0.55, heightScale * 0.85, peakH);
    cTmp.copy(baseColor).lerp(ridgeColor, yNorm * 0.72);
    if (snowHint > 0.01) {
      cTmp.lerp(new THREE.Color(0xc8d2d9), snowHint * 0.25);
    }
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  return mesh;
}

function smoothstepJs(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createStudioFloor() {
  const group = new THREE.Group();
  const grid = new THREE.GridHelper(44, 44, 0x005492, 0xc3d5e2);
  grid.material.transparent = true;
  grid.material.opacity = 0.42;
  grid.position.y = -0.35;
  group.add(grid);

  const ringGeo = new THREE.RingGeometry(5.9, 6.02, 72);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x005492,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = -0.33;
  group.add(ring);
  group.visible = false;
  return group;
}

export function createEnvironment(scene, renderer, initialWaterlineY = 3.35) {
  let currentMode = 'golden';
  let waterlineY = initialWaterlineY;
  let waterVisible = true;
  let isUnderwater = false;

  const preset = LIGHTING_PRESETS[currentMode];
  const fog = new THREE.FogExp2(preset.fogColor, preset.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(preset.bgColor);

  // Lights
  const sunLight = new THREE.DirectionalLight(preset.sunColor, preset.sunIntensity);
  sunLight.position.copy(preset.sunDir).multiplyScalar(34);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 90;
  const shadowExtent = 24.5;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.025;
  sunLight.target.position.set(0, 4.5, 0);
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(preset.hemiSky, preset.hemiGround, preset.hemiIntensity);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(preset.rimColor, preset.rimIntensity);
  rimLight.position.set(18, 12, 22);
  scene.add(rimLight);

  // Gentle upward bounce light so submerged hull & cantilevered soffit read crisply
  const underLight = new THREE.DirectionalLight(preset.underColor, preset.underIntensity);
  underLight.position.set(6, -18, 10);
  scene.add(underLight);

  // Sky dome
  const skyDome = createSkyDome(preset);
  scene.add(skyDome);

  // Water surface
  const waterMesh = createCoastalWater(preset, waterlineY);
  scene.add(waterMesh);

  // Procedural BC coastal fjord mountains (2 concentric rings for lush depth)
  const fjordGroup = new THREE.Group();
  // Open the fjord valley right behind the bunkhouse toward the golden sun
  const saddleAzimuth = Math.atan2(-0.88, -0.47);
  const mountainNear = buildFjordRingMesh(
    150, 240, 14, 1.15, 52, preset.mountainNear, preset.mountainMid, saddleAzimuth
  );
  const mountainFar = buildFjordRingMesh(
    240, 240, 12, 4.2, 82, preset.mountainMid, preset.mountainFar, saddleAzimuth
  );
  fjordGroup.add(mountainNear, mountainFar);
  fjordGroup.position.y = waterlineY;
  scene.add(fjordGroup);

  // Blueprint studio floor grid
  const studioFloor = createStudioFloor();
  scene.add(studioFloor);

  // Lightweight procedural PMREM environment map for metallic yokes/cables & glass
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  let envRT = null;

  function rebuildEnvMap(p) {
    if (envRT) {
      envRT.dispose();
    }
    const envScene = new THREE.Scene();
    const envSky = createSkyDome(p);
    envSky.scale.setScalar(0.1);
    envScene.add(envSky);

    const floorGeo = new THREE.SphereGeometry(20, 24, 16);
    const floorMat = new THREE.MeshBasicMaterial({ color: p.hemiGround, side: THREE.BackSide });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.scale.set(1, 0.25, 1);
    floorMesh.position.y = -4;
    envScene.add(floorMesh);

    envRT = pmremGenerator.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    envSky.geometry.dispose();
    envSky.material.dispose();
    floorGeo.dispose();
    floorMat.dispose();
  }

  rebuildEnvMap(preset);

  function setLightingMode(mode) {
    const p = LIGHTING_PRESETS[mode] || LIGHTING_PRESETS.golden;
    currentMode = LIGHTING_PRESETS[mode] ? mode : 'golden';

    scene.background.setHex(p.bgColor);
    if (!isUnderwater) {
      fog.color.setHex(p.fogColor);
      fog.density = p.fogDensity;
    }

    sunLight.color.setHex(p.sunColor);
    sunLight.intensity = p.sunIntensity;
    sunLight.position.copy(p.sunDir).multiplyScalar(34);

    hemiLight.color.setHex(p.hemiSky);
    hemiLight.groundColor.setHex(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity;

    rimLight.color.setHex(p.rimColor);
    rimLight.intensity = p.rimIntensity;

    underLight.color.setHex(p.underColor);
    underLight.intensity = p.underIntensity;

    skyDome.material.uniforms.uTopColor.value.copy(p.skyTop);
    skyDome.material.uniforms.uMidColor.value.copy(p.skyMid);
    skyDome.material.uniforms.uHorizonColor.value.copy(p.skyHorizon);
    skyDome.material.uniforms.uSunDir.value.copy(p.sunDir);
    skyDome.material.uniforms.uSunColor.value.copy(p.sunDiscColor);
    skyDome.material.uniforms.uCloudOpacity.value = p.showFjord ? (currentMode === 'golden' ? 0.22 : 0.28) : 0.0;

    waterMesh.material.uniforms.uSunDir.value.copy(p.sunDir);
    waterMesh.material.uniforms.uSunColor.value.copy(p.waterSpecColor);
    waterMesh.material.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    waterMesh.material.uniforms.uSkyTop.value.copy(p.skyTop);
    waterMesh.material.uniforms.uDeepColor.value.copy(p.waterDeep);
    waterMesh.material.uniforms.uShallowColor.value.copy(p.waterShallow);
    waterMesh.material.uniforms.uFogColor.value.setHex(p.fogColor);
    waterMesh.material.uniforms.uFogDensity.value = p.fogDensity;
    waterMesh.material.uniforms.uStudioMode.value = p.showFjord ? 0.0 : 1.0;

    fjordGroup.visible = p.showFjord;
    studioFloor.visible = !p.showFjord;

    // Tint mountains gently for lighting mode
    mountainNear.material.color.setHex(currentMode === 'golden' ? 0xd9c7b2 : 0xffffff);
    mountainFar.material.color.setHex(currentMode === 'golden' ? 0xe0c8ad : 0xffffff);

    renderer.toneMappingExposure = p.exposure;
    rebuildEnvMap(p);
  }

  function setWaterlineY(y) {
    if (typeof y === 'number' && Number.isFinite(y)) {
      waterlineY = y;
      waterMesh.position.y = waterlineY;
      fjordGroup.position.y = waterlineY;
    }
  }

  function setHullRadius(r) {
    if (typeof r === 'number' && Number.isFinite(r) && r > 1) {
      waterMesh.material.uniforms.uHullRadius.value = r;
    }
  }

  function setWaterCutoutPolys(polys, fallbackRadius = 7.2) {
    const packed = buildConvexCutoutUniforms(polys, fallbackRadius, 0.22);
    waterMesh.material.uniforms.uPolyCount.value = packed.count;
    waterMesh.material.uniforms.uPolyEdgeCounts.value.copy(packed.edgeCounts);
    const dst = waterMesh.material.uniforms.uPolyPlanes.value;
    for (let i = 0; i < 24; i++) {
      dst[i].copy(packed.planes[i]);
    }
    if (typeof fallbackRadius === 'number' && fallbackRadius > 1) {
      waterMesh.material.uniforms.uHullRadius.value = fallbackRadius;
    }
  }

  function setWaterVisible(visible) {
    waterVisible = !!visible;
    waterMesh.visible = waterVisible;
  }

  function update(dt, elapsed, camera) {
    waterMesh.material.uniforms.uTime.value = elapsed;
    skyDome.material.uniforms.uTime.value = elapsed;

    const p = LIGHTING_PRESETS[currentMode];
    const nowUnder = waterVisible && camera.position.y < waterlineY - 0.05;
    if (nowUnder !== isUnderwater) {
      isUnderwater = nowUnder;
      waterMesh.material.uniforms.uCameraUnderwater.value = isUnderwater ? 1.0 : 0.0;
      waterMesh.material.depthWrite = !isUnderwater;
      if (isUnderwater) {
        fog.color.setHex(p.underwaterFogColor);
        fog.density = p.underwaterFogDensity;
        underLight.intensity = p.underIntensity * 1.6;
      } else {
        fog.color.setHex(p.fogColor);
        fog.density = p.fogDensity;
        underLight.intensity = p.underIntensity;
      }
    }
  }

  function dispose() {
    if (envRT) envRT.dispose();
    pmremGenerator.dispose();
  }

  return {
    setLightingMode,
    getLightingMode: () => currentMode,
    setWaterVisible,
    isWaterVisible: () => waterVisible,
    setWaterlineY,
    getWaterlineY: () => waterlineY,
    setHullRadius,
    setWaterCutoutPolys,
    isCameraUnderwater: () => isUnderwater,
    update,
    dispose,
  };
}

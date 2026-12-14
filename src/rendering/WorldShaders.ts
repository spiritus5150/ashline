import * as THREE from 'three';

export interface WorldShaderUniforms {
  uTime: { value: number };
  uWetness: { value: number };
  uFogColorLow: { value: THREE.Color };
  uFogColorHigh: { value: THREE.Color };
  uFogDensityLow: { value: number };
  uFogDensityHigh: { value: number };
  uFogHeightScale: { value: number };
  uFogMaxOpacity: { value: number };
  uFogBaseHeight: { value: number };
  uLightningFlash: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunGlowColor: { value: THREE.Color };
}

export interface WorldShaderUpdateParams {
  time?: number;
  wetness?: number;
  fogColorLow?: THREE.ColorRepresentation;
  fogColorHigh?: THREE.ColorRepresentation;
  fogDensityLow?: number;
  fogDensityHigh?: number;
  fogHeightScale?: number;
  fogMaxOpacity?: number;
  fogBaseHeight?: number;
  lightningFlash?: number;
  sunDir?: THREE.Vector3;
  sunGlowColor?: THREE.ColorRepresentation;
}

export interface WetPuddleOptions {
  puddleScale?: number;
  puddleThreshold?: number;
  puddleSoftness?: number;
  puddleRoughness?: number;
  wetDarken?: number;
  rippleStrength?: number;
  heightBias?: number;
  maxPuddleHeight?: number;
}

export function createWorldShaderUniforms(): WorldShaderUniforms {
  return {
    uTime: { value: 0 },
    uWetness: { value: 0.85 },
    uFogColorLow: { value: new THREE.Color('#1d242c') },
    uFogColorHigh: { value: new THREE.Color('#394552') },
    uFogDensityLow: { value: 0.0068 },
    uFogDensityHigh: { value: 0.0031 },
    uFogHeightScale: { value: 0.14 },
    uFogMaxOpacity: { value: 0.87 },
    uFogBaseHeight: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.55, 0.42, -0.72).normalize() },
    uSunGlowColor: { value: new THREE.Color('#5a6d7e') },
  };
}

let sharedUniformsSingleton: WorldShaderUniforms | null = null;

export function getSharedWorldUniforms(): WorldShaderUniforms {
  if (!sharedUniformsSingleton) {
    sharedUniformsSingleton = createWorldShaderUniforms();
  }
  return sharedUniformsSingleton;
}

export function updateWorldShaderUniforms(
  uniforms: WorldShaderUniforms,
  params: WorldShaderUpdateParams
): void {
  if (params.time !== undefined) uniforms.uTime.value = params.time;
  if (params.wetness !== undefined) uniforms.uWetness.value = params.wetness;
  if (params.fogColorLow !== undefined) uniforms.uFogColorLow.value.set(params.fogColorLow);
  if (params.fogColorHigh !== undefined) uniforms.uFogColorHigh.value.set(params.fogColorHigh);
  if (params.fogDensityLow !== undefined) uniforms.uFogDensityLow.value = params.fogDensityLow;
  if (params.fogDensityHigh !== undefined) uniforms.uFogDensityHigh.value = params.fogDensityHigh;
  if (params.fogHeightScale !== undefined) uniforms.uFogHeightScale.value = params.fogHeightScale;
  if (params.fogMaxOpacity !== undefined) uniforms.uFogMaxOpacity.value = params.fogMaxOpacity;
  if (params.fogBaseHeight !== undefined) uniforms.uFogBaseHeight.value = params.fogBaseHeight;
  if (params.lightningFlash !== undefined) uniforms.uLightningFlash.value = params.lightningFlash;
  if (params.sunDir !== undefined) uniforms.uSunDir.value.copy(params.sunDir).normalize();
  if (params.sunGlowColor !== undefined) uniforms.uSunGlowColor.value.set(params.sunGlowColor);
}

const VERT_COMMON_PARS = /* glsl */ `
varying vec3 vAshWorldPos;
varying vec3 vAshWorldNormal;
`;

const VERT_NORMAL_SNIPPET = /* glsl */ `
#include <skinnormal_vertex>
vec3 ashLocalN = objectNormal;
#ifdef USE_INSTANCING
  ashLocalN = mat3( instanceMatrix ) * ashLocalN;
#endif
vAshWorldNormal = normalize( mat3( modelMatrix ) * ashLocalN );
`;

const VERT_POS_SNIPPET = /* glsl */ `
#include <project_vertex>
vec4 ashWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  ashWorldPos4 = instanceMatrix * ashWorldPos4;
#endif
ashWorldPos4 = modelMatrix * ashWorldPos4;
vAshWorldPos = ashWorldPos4.xyz;
`;

const FRAG_HEIGHT_FOG_PARS = /* glsl */ `
uniform vec3 uFogColorLow;
uniform vec3 uFogColorHigh;
uniform float uFogDensityLow;
uniform float uFogDensityHigh;
uniform float uFogHeightScale;
uniform float uFogMaxOpacity;
uniform float uFogBaseHeight;
uniform float uLightningFlash;
uniform vec3 uSunDir;
uniform vec3 uSunGlowColor;
varying vec3 vAshWorldPos;
varying vec3 vAshWorldNormal;
`;

const FRAG_HEIGHT_FOG_APPLY = /* glsl */ `
{
  vec3 ashToFrag = vAshWorldPos - cameraPosition;
  float ashDist = length( ashToFrag );
  vec3 ashViewDir = ashToFrag / max( ashDist, 0.0001 );

  float ashY0 = cameraPosition.y - uFogBaseHeight;
  float ashY1 = vAshWorldPos.y - uFogBaseHeight;
  float ashDy = ashY1 - ashY0;
  float ashK = max( 0.015, uFogHeightScale );

  float ashLowWeight;
  if ( abs( ashDy ) < 0.02 ) {
    ashLowWeight = exp( -max( 0.0, ashY0 ) * ashK );
  } else {
    float e0 = exp( -max( 0.0, ashY0 ) * ashK );
    float e1 = exp( -max( 0.0, ashY1 ) * ashK );
    ashLowWeight = clamp( abs( e0 - e1 ) / max( 0.001, abs( ashDy ) * ashK ), 0.0, 1.0 );
  }
  // Pool thick mist inside sunken ditches, flooded avenues, and tectonic craters
  float ashDepressionBoost = smoothstep( 0.4, -2.8, min( ashY0, ashY1 ) );
  ashLowWeight = mix( ashLowWeight, 1.0, ashDepressionBoost * 0.65 );

  float ashLowFog = 1.0 - exp( -ashDist * uFogDensityLow * ashLowWeight );
  float ashHighFog = 1.0 - exp( -( ashDist * uFogDensityHigh ) * ( ashDist * uFogDensityHigh ) );
  float ashElevFade = mix( 1.0, 0.82, smoothstep( 0.06, 0.34, ashViewDir.y ) );
  float ashFogFactor = clamp( ( 1.0 - ( 1.0 - ashLowFog ) * ( 1.0 - ashHighFog ) ) * ashElevFade, 0.0, uFogMaxOpacity );

  float ashHeightMix = smoothstep( 0.0, 26.0, max( 0.0, ashY1 ) );
  vec3 ashFogColor = mix( uFogColorLow, uFogColorHigh, clamp( ashHeightMix * 0.62 + ( 1.0 - ashLowWeight ) * 0.38, 0.0, 1.0 ) );
  // Match overcast sky-dome zenith darkening so tall distant silhouettes never glow brighter than the sky behind them
  ashFogColor *= mix( 1.0, 0.68, smoothstep( 0.05, 0.38, max( 0.0, ashViewDir.y ) ) );

  // Directional horizon Mie in-scattering across 240m-520m open-world vistas
  float ashMie = pow( max( dot( ashViewDir, normalize( uSunDir ) ), 0.0 ), 4.0 ) * smoothstep( 24.0, 250.0, ashDist );
  ashFogColor += uSunGlowColor * ashMie * 0.34;

  // Storm sheet lightning scatter through mist
  ashFogColor += vec3( 0.28, 0.36, 0.50 ) * uLightningFlash * ( 0.35 + 0.65 * ashHeightMix );

  outgoingLight = mix( outgoingLight, ashFogColor, ashFogFactor );
}
#include <opaque_fragment>
`;

const FRAG_PUDDLE_PARS = /* glsl */ `
uniform float uTime;
uniform float uWetness;
uniform float uPuddleScale;
uniform float uPuddleThreshold;
uniform float uPuddleSoftness;
uniform float uPuddleRoughness;
uniform float uWetDarken;
uniform float uRippleStrength;
uniform float uPuddleHeightBias;
uniform float uPuddleMaxHeight;

float ashHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

vec2 ashHash22( vec2 p ) {
  float n = sin( dot( p, vec2( 127.1, 311.7 ) ) );
  return fract( vec2( 262144.0, 32768.0 ) * n );
}

float ashValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = ashHash21( i );
  float b = ashHash21( i + vec2( 1.0, 0.0 ) );
  float c = ashHash21( i + vec2( 0.0, 1.0 ) );
  float d = ashHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float ashPuddleFbm( vec2 xz ) {
  float v = 0.0;
  v += 0.56 * ashValueNoise( xz );
  v += 0.30 * ashValueNoise( xz * 2.13 + vec2( 17.3, 9.1 ) );
  v += 0.14 * ashValueNoise( xz * 4.47 + vec2( 3.7, 24.8 ) );
  return v;
}

vec2 ashRainRippleLayer( vec2 xz, float t, float cellScale ) {
  vec2 p = xz * cellScale;
  vec2 cell = floor( p );
  vec2 local = fract( p );
  vec2 rnd = ashHash22( cell );
  vec2 center = vec2( 0.25 ) + rnd * 0.5;
  vec2 delta = local - center;
  float r = length( delta );

  float speed = 1.15 + rnd.x * 0.55;
  float phase = fract( t * speed + rnd.y );
  float radius = phase * 0.46;
  float ringDist = r - radius;

  // Narrow concentric wave packet decaying cleanly before cell border
  float envelope = exp( -ringDist * ringDist * 95.0 ) * ( 1.0 - phase ) * smoothstep( 0.48, 0.12, r );
  float slope = sin( ringDist * 42.0 ) * envelope;
  return ( delta / max( r, 0.001 ) ) * slope;
}
`;

const FRAG_PUDDLE_MASK_AND_COLOR = /* glsl */ `
#include <color_fragment>
float ashUpMask = smoothstep( 0.72, 0.94, vAshWorldNormal.y );
float ashHeightGate = smoothstep( uPuddleMaxHeight + 0.6, uPuddleMaxHeight - 0.5, vAshWorldPos.y );

// Dual-scale world-space macro modulation (0.028/m & 0.009/m) breaks up 4m UV tiling completely
float ashMacroFine = ashPuddleFbm( vAshWorldPos.xz * 0.028 + vec2( 5.7, -11.3 ) );
float ashMacroBroad = ashPuddleFbm( vAshWorldPos.xz * 0.009 + vec2( -19.4, 8.2 ) );
float ashSootStreak = ashValueNoise(
  vec2(
    vAshWorldPos.x * 0.028 + vAshWorldPos.z * 0.009,
    vAshWorldPos.z * 0.028 - vAshWorldPos.x * 0.009
  ) + vec2( 31.1, 14.6 )
);
float ashMacroBlend = clamp( 0.50 * ashMacroFine + 0.32 * ashMacroBroad + 0.18 * ashSootStreak, 0.0, 1.0 );

float ashNoise = ashPuddleFbm( vAshWorldPos.xz * uPuddleScale ) * 0.78 + ashMacroFine * 0.22;
float ashDepress = clamp( -vAshWorldPos.y * uPuddleHeightBias, -0.18, 0.32 );
float ashPuddleMask = smoothstep(
  uPuddleThreshold - uPuddleSoftness,
  uPuddleThreshold + uPuddleSoftness,
  ashNoise + ashDepress
) * ashUpMask * ashHeightGate * clamp( uWetness, 0.0, 1.0 );

// Subtle non-repeating soot streaks, damp patches & pale silicate ash drifts across ground expanses
vec3 ashSootTint = vec3( 0.80, 0.82, 0.86 );
vec3 ashDriftTint = vec3( 1.13, 1.11, 1.07 );
vec3 ashMacroAlbedo = mix( ashSootTint, ashDriftTint, smoothstep( 0.16, 0.84, ashMacroBlend ) );
diffuseColor.rgb *= mix( vec3( 1.0 ), ashMacroAlbedo, mix( 0.35, 0.92, ashUpMask ) );

// Darken rain-soaked porous stone/asphalt; darken puddles further for deep wet contrast
float ashDampPatch = mix( 0.88, 0.77, smoothstep( 0.62, 0.22, ashMacroFine ) );
float ashDampFactor = mix( 1.0, mix( ashDampPatch, uWetDarken, ashPuddleMask ), clamp( uWetness, 0.0, 1.0 ) );
diffuseColor.rgb *= ashDampFactor;
`;

const FRAG_PUDDLE_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
float ashMacroRoughMod = mix( 0.83, 1.09, smoothstep( 0.20, 0.82, ashMacroBlend ) );
float ashDampRough = clamp( roughnessFactor * ashMacroRoughMod * mix( 1.0, 0.74, clamp( uWetness, 0.0, 1.0 ) ), 0.10, 0.99 );
roughnessFactor = mix( ashDampRough, uPuddleRoughness, ashPuddleMask );
`;

const FRAG_PUDDLE_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
if ( ashPuddleMask > 0.01 ) {
  float ashCamDist = length( vAshWorldPos - cameraPosition );
  float ashRippleFade = smoothstep( 36.0, 6.0, ashCamDist ) * uRippleStrength;

  vec2 ashRippleGrad = vec2( 0.0 );
  if ( ashRippleFade > 0.005 ) {
    ashRippleGrad += ashRainRippleLayer( vAshWorldPos.xz, uTime, 1.65 );
    ashRippleGrad += ashRainRippleLayer( vAshWorldPos.xz + vec2( 11.4, 5.9 ), uTime * 1.18 + 0.37, 2.55 ) * 0.72;
    ashRippleGrad *= ashRippleFade;
  }

  vec3 ashWorldWaterN = normalize( vAshWorldNormal + vec3( ashRippleGrad.x, 0.0, ashRippleGrad.y ) );
  vec3 ashViewWaterN = normalize( mat3( viewMatrix ) * ashWorldWaterN );
  // Flatten rough tarmac micro-bumps into glassy rain-rippled puddle surface
  normal = normalize( mix( normal, ashViewWaterN, clamp( ashPuddleMask * 0.92, 0.0, 0.96 ) ) );
}
`;

function bindWorldUniforms(
  shader: THREE.WebGLProgramParametersWithUniforms,
  uniforms: WorldShaderUniforms
): void {
  shader.uniforms.uTime = uniforms.uTime;
  shader.uniforms.uWetness = uniforms.uWetness;
  shader.uniforms.uFogColorLow = uniforms.uFogColorLow;
  shader.uniforms.uFogColorHigh = uniforms.uFogColorHigh;
  shader.uniforms.uFogDensityLow = uniforms.uFogDensityLow;
  shader.uniforms.uFogDensityHigh = uniforms.uFogDensityHigh;
  shader.uniforms.uFogHeightScale = uniforms.uFogHeightScale;
  shader.uniforms.uFogMaxOpacity = uniforms.uFogMaxOpacity;
  shader.uniforms.uFogBaseHeight = uniforms.uFogBaseHeight;
  shader.uniforms.uLightningFlash = uniforms.uLightningFlash;
  shader.uniforms.uSunDir = uniforms.uSunDir;
  shader.uniforms.uSunGlowColor = uniforms.uSunGlowColor;
}

/**
 * Patches a MeshStandardMaterial with analytic dual-layer exponential Height Fog
 * computed from custom varyings vAshWorldPos / vAshWorldNormal (hardware WebGL2 + SwiftShader safe).
 */
export function applyHeightFog(
  mat: THREE.MeshStandardMaterial,
  uniforms: WorldShaderUniforms = getSharedWorldUniforms()
): THREE.MeshStandardMaterial {
  if (mat.userData.ashShaderMode === 'height_fog' || mat.userData.ashShaderMode === 'wet_puddle') {
    return mat;
  }
  mat.userData.ashShaderMode = 'height_fog';
  mat.userData.ashUniforms = uniforms;
  mat.fog = false;

  mat.onBeforeCompile = (shader) => {
    bindWorldUniforms(shader, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_COMMON_PARS}`)
      .replace('#include <skinnormal_vertex>', VERT_NORMAL_SNIPPET)
      .replace('#include <project_vertex>', VERT_POS_SNIPPET);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEIGHT_FOG_PARS}`)
      .replace('#include <opaque_fragment>', FRAG_HEIGHT_FOG_APPLY)
      .replace('#include <fog_fragment>', '/* height fog applied in linear HDR space */');
  };

  mat.customProgramCacheKey = () => 'ashline_height_fog_v1';
  mat.needsUpdate = true;
  return mat;
}

/**
 * Patches a MeshStandardMaterial with world-space multi-octave wet puddles,
 * animated concentric raindrop ripple normal perturbation, darkened wet albedo,
 * glossy puddle roughness (~0.08), AND dual-layer Height Fog.
 */
export function applyWetPuddleShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: WorldShaderUniforms = getSharedWorldUniforms(),
  opts?: WetPuddleOptions
): THREE.MeshStandardMaterial {
  if (mat.userData.ashShaderMode === 'wet_puddle') {
    return mat;
  }

  const resolved: Required<WetPuddleOptions> = {
    puddleScale: opts?.puddleScale ?? 0.085,
    puddleThreshold: opts?.puddleThreshold ?? 0.54,
    puddleSoftness: opts?.puddleSoftness ?? 0.14,
    puddleRoughness: opts?.puddleRoughness ?? 0.08,
    wetDarken: opts?.wetDarken ?? 0.56,
    rippleStrength: opts?.rippleStrength ?? 0.24,
    heightBias: opts?.heightBias ?? 0.22,
    maxPuddleHeight: opts?.maxPuddleHeight ?? 3.5,
  };

  mat.userData.ashShaderMode = 'wet_puddle';
  mat.userData.ashUniforms = uniforms;
  mat.userData.ashPuddleOpts = resolved;
  mat.fog = false;

  const puddleUniforms = {
    uPuddleScale: { value: resolved.puddleScale },
    uPuddleThreshold: { value: resolved.puddleThreshold },
    uPuddleSoftness: { value: resolved.puddleSoftness },
    uPuddleRoughness: { value: resolved.puddleRoughness },
    uWetDarken: { value: resolved.wetDarken },
    uRippleStrength: { value: resolved.rippleStrength },
    uPuddleHeightBias: { value: resolved.heightBias },
    uPuddleMaxHeight: { value: resolved.maxPuddleHeight },
  };

  mat.onBeforeCompile = (shader) => {
    bindWorldUniforms(shader, uniforms);
    Object.assign(shader.uniforms, puddleUniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_COMMON_PARS}`)
      .replace('#include <skinnormal_vertex>', VERT_NORMAL_SNIPPET)
      .replace('#include <project_vertex>', VERT_POS_SNIPPET);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${FRAG_HEIGHT_FOG_PARS}\n${FRAG_PUDDLE_PARS}`
      )
      .replace('#include <color_fragment>', FRAG_PUDDLE_MASK_AND_COLOR)
      .replace('#include <roughnessmap_fragment>', FRAG_PUDDLE_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', FRAG_PUDDLE_NORMAL)
      .replace('#include <opaque_fragment>', FRAG_HEIGHT_FOG_APPLY)
      .replace('#include <fog_fragment>', '/* wet puddle + height fog applied in linear HDR space */');
  };

  mat.customProgramCacheKey = () => 'ashline_wet_puddle_fog_v1';
  mat.needsUpdate = true;
  return mat;
}

const FRAG_INSTANCED_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
#if defined( USE_COLOR_ALPHA )
  totalEmissiveRadiance *= vColor.rgb;
#elif defined( USE_COLOR )
  totalEmissiveRadiance *= vColor;
#endif
`;

/**
 * Patches a MeshStandardMaterial with Height Fog AND per-instance HDR emissive color
 * modulation via InstancedMesh.setColorAt() (used for 1-draw-call crate/vault LED arrays).
 */
export function applyInstancedEmissiveHeightFog(
  mat: THREE.MeshStandardMaterial,
  uniforms: WorldShaderUniforms = getSharedWorldUniforms()
): THREE.MeshStandardMaterial {
  if (mat.userData.ashShaderMode === 'height_fog_inst_emissive') {
    return mat;
  }
  mat.userData.ashShaderMode = 'height_fog_inst_emissive';
  mat.userData.ashUniforms = uniforms;
  mat.fog = false;

  mat.onBeforeCompile = (shader) => {
    bindWorldUniforms(shader, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_COMMON_PARS}`)
      .replace('#include <skinnormal_vertex>', VERT_NORMAL_SNIPPET)
      .replace('#include <project_vertex>', VERT_POS_SNIPPET);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEIGHT_FOG_PARS}`)
      .replace('#include <emissivemap_fragment>', FRAG_INSTANCED_EMISSIVE)
      .replace('#include <opaque_fragment>', FRAG_HEIGHT_FOG_APPLY)
      .replace('#include <fog_fragment>', '/* instanced emissive + height fog in linear HDR space */');
  };

  mat.customProgramCacheKey = () => 'ashline_height_fog_inst_emissive_v1';
  mat.needsUpdate = true;
  return mat;
}

/**
 * Clones a MeshStandardMaterial while preserving any ASHLINE height-fog or wet-puddle shader patches
 * (Three.js Material.clone() does not copy onBeforeCompile or customProgramCacheKey).
 */
export function cloneAshMaterial(mat: THREE.Material): THREE.Material {
  const cloned = mat.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    const mode = mat.userData.ashShaderMode as
      | 'height_fog'
      | 'wet_puddle'
      | 'height_fog_inst_emissive'
      | undefined;
    const uniforms = (mat.userData.ashUniforms as WorldShaderUniforms | undefined) ?? getSharedWorldUniforms();
    cloned.userData = { ...mat.userData };
    delete cloned.userData.ashShaderMode;
    if (mode === 'wet_puddle') {
      applyWetPuddleShader(cloned, uniforms, mat.userData.ashPuddleOpts as WetPuddleOptions | undefined);
    } else if (mode === 'height_fog_inst_emissive') {
      applyInstancedEmissiveHeightFog(cloned, uniforms);
    } else if (mode === 'height_fog') {
      applyHeightFog(cloned, uniforms);
    }
  }
  return cloned;
}

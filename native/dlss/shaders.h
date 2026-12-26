// Compute shaders, compiled at start with the system's d3dcompiler. One root signature: 8 constants, t0-t3, u0-u1, a
// linear clamp sampler.
#pragma once
static const char* SHADERS = R"(
cbuffer C : register(b0) { float4 a; float4 b; };
Texture2D<float4> T0 : register(t0); Texture2D<float4> T1 : register(t1);
Texture2D<float4> T2 : register(t2); Texture2D<float4> T3 : register(t3);
RWTexture2D<float4> U0 : register(u0); RWTexture2D<float4> U1 : register(u1);
SamplerState S : register(s0);

// The YUV matrix is b.xy = Kr, Kb (BT.601 or BT.709), limited range; b.z = 1 when the input is full range.
// NV12 (T0 luma, T1 chroma) -> RGB. a.xy = 1/size
[numthreads(8,8,1)] void FromNv12(uint3 p : SV_DispatchThreadID) {
  float y = b.z > 0 ? T0[p.xy].r : (T0[p.xy].r * 255 - 16) / 219, kg = 1 - b.x - b.y;
  float2 c = (T1.SampleLevel(S, (p.xy + 0.5) * a.xy, 0).rg * 255 - 128) / (b.z > 0 ? 255 : 224);
  float r = y + 2 * (1 - b.x) * c.y, l = y + 2 * (1 - b.y) * c.x;
  U0[p.xy] = float4(saturate(float3(r, (y - b.x * r - b.y * l) / kg, l)), 1);
}
// The picture sampled a fraction of a pixel off (a.zw), Catmull-Rom: the camera shake DLSS expects. a.xy = 1/size
[numthreads(8,8,1)] void Shift(uint3 p : SV_DispatchThreadID) {
  float2 at = p.xy + 0.5 + a.zw, c = floor(at - 0.5) + 0.5, f = at - c;
  float2 w[4] = { f * (-0.5 + f * (1 - 0.5 * f)), 1 + f * f * (-2.5 + 1.5 * f), f * (0.5 + f * (2 - 1.5 * f)), f * f * (-0.5 + 0.5 * f) };
  float3 r = 0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++)
    r += T0.SampleLevel(S, (c + float2(x - 1, y - 1)) * a.xy, 0).rgb * w[x].x * w[y].y;
  U0[p.xy] = float4(saturate(r), 1);
}
float3 yuv(float3 c) {
  float y = dot(c, float3(b.x, 1 - b.x - b.y, b.y));
  return float3((16 + 219 * y) / 255, (128 + 112 * (c.b - y) / (1 - b.y)) / 255, (128 + 112 * (c.r - y) / (1 - b.x)) / 255);
}
// RGB -> NV12 planes (U0 luma, U1 chroma)
[numthreads(8,8,1)] void ToLuma(uint3 p : SV_DispatchThreadID) { U0[p.xy] = yuv(T0[p.xy].rgb).x; }
[numthreads(8,8,1)] void ToChroma(uint3 p : SV_DispatchThreadID) {
  U1[p.xy] = float4(yuv(T0.SampleLevel(S, (p.xy * 2 + 1) * a.xy, 0).rgb).yz, 0, 0);
}
// Halve a luma image. a.xy = 1/output size
[numthreads(8,8,1)] void Half(uint3 p : SV_DispatchThreadID) { U0[p.xy] = T0.SampleLevel(S, (p.xy + 0.5) * a.xy, 0).r; }

// Block matching at one pyramid level: T0 this frame, T1 the last, T2 the coarser level's motion.
// Motion is in this level's pixels, from this frame back to the last. a.xy = level size, a.z = search radius,
// a.w = 1 when there is a coarser level.
float sad(float2 centre, float2 mv, float best) {
  float s = 0;
  [loop] for (int y = -4; y < 4; y++) {
    for (int x = -4; x < 4; x++) {
      float2 q = centre + float2(x, y) + 0.5;
      s += abs(T0.SampleLevel(S, q / a.xy, 0).r - T1.SampleLevel(S, (q + mv) / a.xy, 0).r);
    }
    if (s >= best) break;
  }
  return s;
}
[numthreads(8,8,1)] void Flow(uint3 p : SV_DispatchThreadID) {
  float2 centre = p.xy * 4 + 2;
  // A small cost for moving at all and for leaving the neighbourhood's motion keeps flat areas still.
  float2 start = 0; float best = sad(centre, 0, 1e9) - 0.12;
  if (a.w > 0) {
    uint w, h; T2.GetDimensions(w, h);
    int2 c = int2(p.xy / 2), side = int2(p.xy % 2) * 2 - 1;
    int2 off[5] = { int2(0,0), int2(side.x,0), int2(0,side.y), int2(-side.x,0), int2(0,-side.y) };
    for (int i = 0; i < 5; i++) {
      float2 v = T2[clamp(c + off[i], 0, int2(w, h) - 1)].xy * 2;
      float s = sad(centre, v, best); if (s < best) { best = s; start = v; }
    }
  }
  float2 mv = start; int r = (int)a.z;
  for (int y = -r; y <= r; y++) for (int x = -r; x <= r; x++) {
    if (x == 0 && y == 0) continue;
    float2 v = start + float2(x, y); float pen = 0.02 * (abs(x) + abs(y));
    float s = sad(centre, v, best - pen) + pen; if (s < best) { best = s; mv = v; }
  }
  if (b.x > 0) for (float st = 0.5; st > 0.2; st *= 0.5) { // the finest level: half, then quarter pixels
    float2 m = mv;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      float2 v = m + float2(x, y) * st; float s = sad(centre, v, best - 0.01) + 0.01; if (s < best) { best = s; mv = v; }
    }
  }
  U0[p.xy] = float4(mv, 0, 0);
}
// Per-pixel motion in full-size pixels: of the four nearest blocks' motions, the one that fits this pixel best.
// T0/T1 full-size luma now / before, T2 the finest motion (at half size). a.xy = full size
[numthreads(8,8,1)] void Spread(uint3 p : SV_DispatchThreadID) {
  uint w, h; T2.GetDimensions(w, h);
  int2 c = int2(floor((p.xy + 0.5) / 8 - 0.5)); float best = 1e9; float2 mv = 0;
  for (int i = 0; i < 4; i++) {
    float2 v = T2[clamp(c + int2(i & 1, i >> 1), 0, int2(w, h) - 1)].xy * 2; float s = 0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      float2 q = p.xy + 0.5 + float2(x, y);
      s += abs(T0.SampleLevel(S, q / a.xy, 0).r - T1.SampleLevel(S, (q + v) / a.xy, 0).r);
    }
    if (s < best) { best = s; mv = v; }
  }
  U0[p.xy] = float4(mv, 0, 0);
}
// Copy / resize with contrast-adaptive sharpening. a.xy = 1/output size, a.z = strength 0..1
[numthreads(8,8,1)] void Sharpen(uint3 p : SV_DispatchThreadID) {
  float2 uv = (p.xy + 0.5) * a.xy;
  float3 e = T0.SampleLevel(S, uv, 0).rgb;
  if (a.z > 0) {
    float3 n = T0.SampleLevel(S, uv + float2(0, -a.y), 0).rgb, s = T0.SampleLevel(S, uv + float2(0, a.y), 0).rgb;
    float3 w = T0.SampleLevel(S, uv + float2(-a.x, 0), 0).rgb, o = T0.SampleLevel(S, uv + float2(a.x, 0), 0).rgb;
    float3 lo = min(e, min(min(n, s), min(w, o))), hi = max(e, max(max(n, s), max(w, o)));
    float3 k = -sqrt(saturate(min(lo, 1 - hi) / max(hi, 1e-4))) * lerp(0.05, 0.2, a.z);
    e = saturate((e + (n + s + w + o) * k) / (1 + 4 * k));
  }
  U0[p.xy] = float4(e, 1);
}
)";

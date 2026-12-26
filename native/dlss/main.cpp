/**
 * profeye-dlss: runs video frames through NVIDIA DLSS (Windows, GeForce RTX). A process of its own, so a driver or DLL
 * problem can't take the app down, started by server/src/dlss.ts.
 *
 *   profeye-dlss --probe dll=<folder>
 *       prints one JSON line: what this GPU, driver and folder can do
 *   profeye-dlss --export dll=<folder> in=1920x1080 out=3840x2160 [settings]
 *       NV12 frames on stdin -> NV12 frames on stdout (ffmpeg on both sides)
 *   profeye-dlss --live token=<secret> dll=… in=… out=… [settings]
 *       stdin: messages [type u8][length u32]: 'F' NV12 frame, 'S' "key=value ..." settings. stdout: the port
 *       where http://127.0.0.1:<port>/<token> gives the frames, once: [length u32][at u32][of u32][gap u32][ms f32][NV12]: place `at` of `of` in the last `gap` input frames
 *       (repeated input frames give nothing)
 *
 * matrix=601|709 range=limited|full: the frames' YUV (frames out are limited range).
 * Settings: sr=0|1 preset=<0 default, else NGX preset number> motion=0|1 sharpen=0..1 fg=<0 off, 1-4 frames out per frame in>
 * (fg=1 is worth having: a 30 fps game in a 60 Hz signal becomes a real 60)
 *
 * DLSS 5 (neural rendering, the user's own nvngx_dlssnr.dll): nr=0|1 nrintensity= nrtone= nrstructure= nrskin=0..1
 * nrmask=0|1 nrstyle=<number>
 *
 * DLSS is made for game engines, which hand it each pixel's motion and depth. A video has neither: motion is estimated
 * from the picture (block matching, shaders.h) and depth is flat.
 */
#define NOMINMAX
#define _CRT_SECURE_NO_WARNINGS
#include <winsock2.h>
#include <d3d12.h>
#include <d3dcompiler.h>
#include <dxgi1_6.h>
#include <fcntl.h>
#include <io.h>
#include <softpub.h>
#include <wincrypt.h>
#include <windows.h>
#include <wintrust.h>
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <map>
#include <string>
#include <vector>
#include "ngx.h"
#include "shaders.h"
using Microsoft::WRL::ComPtr;

[[noreturn]] static void die(const std::string& why) {
  fprintf(stderr, "%s\n", why.c_str());
  fflush(stderr);
  TerminateProcess(GetCurrentProcess(), 1); // NGX's own threads can hang a normal exit
  abort();
}
static void hr(HRESULT r, const char* what) {
  if (FAILED(r)) { char s[160]; snprintf(s, sizeof s, "%s failed (0x%08lx)", what, (unsigned long)r); die(s); }
}
static void ngx(NgxResult r, const char* what) {
  if (!ngxOk(r)) { char s[160]; snprintf(s, sizeof s, "%s failed (NGX 0x%08x)", what, r); die(s); }
}

// ---- settings --------------------------------------------------------------------------------------------------------
struct Settings {
  int inW = 1920, inH = 1080, outW = 1920, outH = 1080, preset = 0, fg = 0;
  bool sr = true, motion = true;
  float kr = 0.2126f, kb = 0.0722f, full = 0;
  float sharpen = 0;
  bool nr = false, nrMask = true;
  int nrStyle = 0;
  float nrIntensity = 1, nrTone = 1, nrStructure = 1, nrSkin = 1;
  std::string dll, token;
  static float unit(const std::string& v) { return std::clamp((float)atof(v.c_str()), 0.f, 1.f); }
  void set(const std::string& kv) {
    auto eq = kv.find('=');
    if (eq == std::string::npos) return;
    std::string k = kv.substr(0, eq), v = kv.substr(eq + 1);
    if (k == "in") sscanf_s(v.c_str(), "%dx%d", &inW, &inH);
    else if (k == "out") sscanf_s(v.c_str(), "%dx%d", &outW, &outH);
    else if (k == "sr") sr = v == "1";
    else if (k == "motion") motion = v == "1";
    else if (k == "preset") preset = atoi(v.c_str());
    else if (k == "sharpen") sharpen = unit(v);
    else if (k == "fg") fg = std::clamp(atoi(v.c_str()), 0, 4);
    else if (k == "matrix") kr = v == "601" ? 0.299f : 0.2126f, kb = v == "601" ? 0.114f : 0.0722f;
    else if (k == "nr") nr = v == "1";
    else if (k == "nrmask") nrMask = v == "1";
    else if (k == "nrstyle") nrStyle = atoi(v.c_str());
    else if (k == "nrintensity") nrIntensity = unit(v);
    else if (k == "nrtone") nrTone = unit(v);
    else if (k == "nrstructure") nrStructure = unit(v);
    else if (k == "nrskin") nrSkin = unit(v);
    else if (k == "range") full = v == "full";
    else if (k == "dll") dll = v;
    else if (k == "token") token = v;
  }
};
static Settings cfg;

static std::wstring wide(const std::string& s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, nullptr, 0);
  std::wstring w(n, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, w.data(), n);
  w.resize(n - 1);
  return w;
}

/** Only DLLs exactly as NVIDIA signed them are loaded: a valid signature, and NVIDIA's name on it. */
static bool signedByNvidia(const std::wstring& file) {
  WINTRUST_FILE_INFO f = {sizeof f, file.c_str()};
  WINTRUST_DATA d = {sizeof d};
  d.dwUIChoice = WTD_UI_NONE;
  d.fdwRevocationChecks = WTD_REVOKE_NONE;
  d.dwUnionChoice = WTD_CHOICE_FILE;
  d.pFile = &f;
  d.dwStateAction = WTD_STATEACTION_VERIFY;
  GUID policy = WINTRUST_ACTION_GENERIC_VERIFY_V2;
  bool ok = WinVerifyTrust((HWND)INVALID_HANDLE_VALUE, &policy, &d) == 0;
  if (ok) {
    auto* p = WTHelperProvDataFromStateData(d.hWVTStateData);
    auto* s = p ? WTHelperGetProvSignerFromChain(p, 0, FALSE, 0) : nullptr;
    auto* c = s ? WTHelperGetProvCertFromChain(s, 0) : nullptr;
    wchar_t name[256] = L"";
    if (c) CertGetNameStringW(c->pCert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nullptr, name, 256);
    ok = wcscmp(name, L"NVIDIA Corporation") == 0;
  }
  d.dwStateAction = WTD_STATEACTION_CLOSE;
  WinVerifyTrust((HWND)INVALID_HANDLE_VALUE, &policy, &d);
  return ok;
}
static const char* dllState(const wchar_t* name) {
  std::wstring p = wide(cfg.dll) + L"\\" + name;
  if (GetFileAttributesW(p.c_str()) == INVALID_FILE_ATTRIBUTES) return "missing";
  return signedByNvidia(p) ? "ok" : "unsigned";
}

/**
 * NVIDIA's runtime loads every nvngx_*.dll in the folder as soon as it starts, wanted or not. So one that isn't as NVIDIA
 * signed it keeps the runtime from being started at all: its name, or "".
 */
static std::string badDll() {
  WIN32_FIND_DATAW f;
  HANDLE h = FindFirstFileW((wide(cfg.dll) + L"\\*nvngx*.dll").c_str(), &f);
  std::string bad;
  if (h == INVALID_HANDLE_VALUE) return bad;
  do {
    if (signedByNvidia(wide(cfg.dll) + L"\\" + f.cFileName)) continue;
    for (const wchar_t* c = f.cFileName; *c; c++) bad += *c > 31 && *c < 127 && *c != '"' && *c != '\\' ? (char)*c : '?';
    break;
  } while (FindNextFileW(h, &f));
  FindClose(h);
  return bad;
}

// ---- Direct3D 12 -----------------------------------------------------------------------------------------------------
struct Tex {
  ComPtr<ID3D12Resource> r;
  D3D12_RESOURCE_STATES state = D3D12_RESOURCE_STATE_COMMON;
  int w = 0, h = 0;
  DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN;
};
static ComPtr<ID3D12Device> dev;
static ComPtr<ID3D12CommandQueue> queue;
static ComPtr<ID3D12CommandAllocator> alloc;
static ComPtr<ID3D12GraphicsCommandList> cl;
static ComPtr<ID3D12Fence> fence;
static HANDLE fenceEvent;
static UINT64 fenceValue = 0;
static ComPtr<ID3D12DescriptorHeap> heap;
static UINT descSize, descAt = 0;
static ComPtr<ID3D12RootSignature> rootSig;
static std::map<std::string, ComPtr<ID3D12PipelineState>> pipelines;
static std::string gpuName;
static const UINT DESCRIPTORS = 4096, TABLE = 6;

static bool openDevice() {
  ComPtr<IDXGIFactory4> factory;
  if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) return false;
  ComPtr<IDXGIAdapter1> ad;
  for (UINT i = 0; factory->EnumAdapters1(i, &ad) == S_OK; i++) {
    DXGI_ADAPTER_DESC1 d;
    ad->GetDesc1(&d);
    if (d.VendorId != 0x10DE) continue;
    char n[128];
    WideCharToMultiByte(CP_UTF8, 0, d.Description, -1, n, 128, nullptr, nullptr);
    gpuName = n;
    return SUCCEEDED(D3D12CreateDevice(ad.Get(), D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&dev)));
  }
  return false;
}
static void setUp() {
  D3D12_COMMAND_QUEUE_DESC q = {};
  hr(dev->CreateCommandQueue(&q, IID_PPV_ARGS(&queue)), "queue");
  hr(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc)), "allocator");
  hr(dev->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc.Get(), nullptr, IID_PPV_ARGS(&cl)), "list");
  hr(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)), "fence");
  fenceEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  D3D12_DESCRIPTOR_HEAP_DESC h = {D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, DESCRIPTORS, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE};
  hr(dev->CreateDescriptorHeap(&h, IID_PPV_ARGS(&heap)), "heap");
  descSize = dev->GetDescriptorHandleIncrementSize(h.Type);
  D3D12_DESCRIPTOR_RANGE ranges[2] = {{D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 4, 0, 0, 0}, {D3D12_DESCRIPTOR_RANGE_TYPE_UAV, 2, 0, 0, 4}};
  D3D12_ROOT_PARAMETER params[2] = {};
  params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
  params[0].Constants = {0, 0, 8};
  params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
  params[1].DescriptorTable = {2, ranges};
  D3D12_STATIC_SAMPLER_DESC s = {};
  s.Filter = D3D12_FILTER_MIN_MAG_LINEAR_MIP_POINT;
  s.AddressU = s.AddressV = s.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
  s.MaxLOD = D3D12_FLOAT32_MAX;
  D3D12_ROOT_SIGNATURE_DESC rs = {2, params, 1, &s, D3D12_ROOT_SIGNATURE_FLAG_NONE};
  ComPtr<ID3DBlob> blob, err;
  hr(D3D12SerializeRootSignature(&rs, D3D_ROOT_SIGNATURE_VERSION_1, &blob, &err), "root signature");
  hr(dev->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&rootSig)), "root signature");
  for (const char* e : {"FromNv12", "Shift", "ToLuma", "ToChroma", "Half", "Flow", "Spread", "Sharpen"}) {
    ComPtr<ID3DBlob> cs, ce;
    if (FAILED(D3DCompile(SHADERS, strlen(SHADERS), nullptr, nullptr, nullptr, e, "cs_5_0", D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &cs, &ce)))
      die(std::string(e) + ": " + (ce ? (const char*)ce->GetBufferPointer() : "shader"));
    D3D12_COMPUTE_PIPELINE_STATE_DESC pd = {rootSig.Get(), {cs->GetBufferPointer(), cs->GetBufferSize()}};
    hr(dev->CreateComputePipelineState(&pd, IID_PPV_ARGS(&pipelines[e])), e);
  }
}
/** Send what's been recorded to the GPU, wait for it, and start again. */
static void flush() {
  hr(cl->Close(), "command list");
  ID3D12CommandList* l[] = {cl.Get()};
  queue->ExecuteCommandLists(1, l);
  hr(queue->Signal(fence.Get(), ++fenceValue), "signal");
  if (fence->GetCompletedValue() < fenceValue) {
    fence->SetEventOnCompletion(fenceValue, fenceEvent);
    WaitForSingleObject(fenceEvent, INFINITE);
  }
  if (FAILED(dev->GetDeviceRemovedReason())) die("The GPU was reset.");
  hr(alloc->Reset(), "allocator");
  hr(cl->Reset(alloc.Get(), nullptr), "list");
  descAt = 0;
}
static Tex texture(int w, int h, DXGI_FORMAT f) {
  D3D12_HEAP_PROPERTIES hp = {D3D12_HEAP_TYPE_DEFAULT};
  D3D12_RESOURCE_DESC d = {D3D12_RESOURCE_DIMENSION_TEXTURE2D, 0, (UINT64)w, (UINT)h, 1, 1, f, {1, 0}, D3D12_TEXTURE_LAYOUT_UNKNOWN,
                           D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS};
  Tex t;
  t.w = w, t.h = h, t.f = f;
  hr(dev->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, t.state, nullptr, IID_PPV_ARGS(&t.r)), "texture");
  return t;
}
static ComPtr<ID3D12Resource> buffer(UINT64 size, D3D12_HEAP_TYPE type) {
  D3D12_HEAP_PROPERTIES hp = {type};
  D3D12_RESOURCE_DESC d = {D3D12_RESOURCE_DIMENSION_BUFFER, 0, size, 1, 1, 1, DXGI_FORMAT_UNKNOWN, {1, 0}, D3D12_TEXTURE_LAYOUT_ROW_MAJOR};
  ComPtr<ID3D12Resource> r;
  hr(dev->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d,
                                  type == D3D12_HEAP_TYPE_UPLOAD ? D3D12_RESOURCE_STATE_GENERIC_READ : D3D12_RESOURCE_STATE_COPY_DEST, nullptr, IID_PPV_ARGS(&r)), "buffer");
  return r;
}
static void to(Tex& t, D3D12_RESOURCE_STATES s) {
  D3D12_RESOURCE_BARRIER b = {};
  if (t.state == s) {
    if (s != D3D12_RESOURCE_STATE_UNORDERED_ACCESS) return;
    b.Type = D3D12_RESOURCE_BARRIER_TYPE_UAV;
    b.UAV.pResource = t.r.Get();
  } else b.Transition = {t.r.Get(), D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, t.state, s};
  cl->ResourceBarrier(1, &b);
  t.state = s;
}
static const auto READ = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
static const auto WRITE = D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
struct K { float v[8]; };
static void run(const char* shader, K k, std::vector<Tex*> in, std::vector<Tex*> out, int w, int h) {
  if (descAt + TABLE > DESCRIPTORS) flush();
  for (auto* t : in) if (t) to(*t, READ);
  for (auto* t : out) if (t) to(*t, WRITE);
  auto cpu = heap->GetCPUDescriptorHandleForHeapStart();
  auto gpu = heap->GetGPUDescriptorHandleForHeapStart();
  cpu.ptr += SIZE_T(descAt) * descSize;
  gpu.ptr += UINT64(descAt) * descSize;
  descAt += TABLE;
  for (UINT i = 0; i < TABLE; i++, cpu.ptr += descSize) {
    bool uav = i >= 4;
    UINT n = uav ? i - 4 : i;
    auto& v = uav ? out : in;
    Tex* t = n < v.size() ? v[n] : nullptr;
    if (uav) {
      D3D12_UNORDERED_ACCESS_VIEW_DESC d = {t ? t->f : DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_UAV_DIMENSION_TEXTURE2D};
      dev->CreateUnorderedAccessView(t ? t->r.Get() : nullptr, nullptr, &d, cpu);
    } else {
      D3D12_SHADER_RESOURCE_VIEW_DESC d = {t ? t->f : DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_SRV_DIMENSION_TEXTURE2D, D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING};
      d.Texture2D.MipLevels = 1;
      dev->CreateShaderResourceView(t ? t->r.Get() : nullptr, &d, cpu);
    }
  }
  ID3D12DescriptorHeap* hs[] = {heap.Get()};
  cl->SetDescriptorHeaps(1, hs);
  cl->SetComputeRootSignature(rootSig.Get());
  cl->SetPipelineState(pipelines[shader].Get());
  cl->SetComputeRoot32BitConstants(0, 8, k.v, 0);
  cl->SetComputeRootDescriptorTable(1, gpu);
  cl->Dispatch((w + 7) / 8, (h + 7) / 8, 1);
}

// ---- DLSS ------------------------------------------------------------------------------------------------------------
static PfnCreate ngxCreate;
static PfnEvaluate ngxEvaluate;
static PfnRelease ngxRelease;
static NgxParams* caps = nullptr;
static PfnGetParams ngxAllocate;
static std::wstring dllDir;
static const wchar_t* dllPaths[1];

static bool openNgx(std::string& why) {
  wchar_t core[MAX_PATH] = L"";
  DWORD n = sizeof core;
  if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\NGXCore", L"NGXPath", RRF_RT_REG_SZ, nullptr, core, &n)) {
    why = "The NVIDIA driver has no DLSS runtime (NGX).";
    return false;
  }
  // No NGX Updater: the driver otherwise starts nvngx_update.exe (with console windows, and online) every time DLSS starts,
  // to look for newer DLLs. Ours come from the user's folder. The driver's own switch, for this process only.
  _putenv_s("__NGX_DISABLE_UPDATER", "1");
  std::wstring p = std::wstring(core) + L"\\_nvngx.dll";
  HMODULE m = LoadLibraryExW(p.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
  if (!m) { why = "The NVIDIA driver's DLSS runtime didn't load."; return false; }
  auto init = (PfnInit)GetProcAddress(m, "NVSDK_NGX_D3D12_Init_ProjectID");
  auto getCaps = (PfnGetParams)GetProcAddress(m, "NVSDK_NGX_D3D12_GetCapabilityParameters");
  ngxAllocate = (PfnGetParams)GetProcAddress(m, "NVSDK_NGX_D3D12_AllocateParameters");
  ngxCreate = (PfnCreate)GetProcAddress(m, "NVSDK_NGX_D3D12_CreateFeature");
  ngxEvaluate = (PfnEvaluate)GetProcAddress(m, "NVSDK_NGX_D3D12_EvaluateFeature");
  ngxRelease = (PfnRelease)GetProcAddress(m, "NVSDK_NGX_D3D12_ReleaseFeature");
  if (!init || !getCaps || !ngxAllocate || !ngxCreate || !ngxEvaluate || !ngxRelease) { why = "This NVIDIA driver is too old for DLSS here."; return false; }
  dllDir = wide(cfg.dll);
  dllPaths[0] = dllDir.c_str();
  NgxCommonInfo info = {};
  info.paths = dllPaths;
  info.pathCount = 1;
  if (getenv("PROFEYE_DLSS_LOG")) {
    info.log = [](const char* m, int, int) { fputs(m, stderr); };
    info.logLevel = 2;
    info.onlyThisLog = true; // its own goes to stdout, where the frames go
  }
  wchar_t tmp[MAX_PATH];
  GetTempPathW(MAX_PATH, tmp); // NGX's logs
  NgxResult r = init("6f0b1f0e-53a5-4b0c-9a0e-6a1d5f2f7c11", 0, "1.0", tmp, dev.Get(), NGX_SDK_VERSION, &info);
  if (ngxOk(r)) r = getCaps(&caps);
  if (!ngxOk(r)) { char s[80]; snprintf(s, sizeof s, "DLSS didn't start (NGX 0x%08x).", r); why = s; return false; }
  return true;
}
static int cap(const char* k) { int v = 0; return caps && ngxOk(caps->Get(k, &v)) ? v : 0; }

// ---- the picture -----------------------------------------------------------------------------------------------------
static const int LEVELS = 4; // 1/2, 1/4, 1/8, 1/16
static Tex lumaIn, chromaIn, colour, neural, shifted, luma[2][LEVELS + 1], flow[LEVELS], mvec, depth, scaled, shown[2], made;
static NgxHandle *srFeature = nullptr, *fgFeature = nullptr, *nrFeature = nullptr;
static NgxParams *srParams = nullptr, *fgParams = nullptr, *nrParams = nullptr;
static ComPtr<ID3D12Resource> upload;
static D3D12_PLACED_SUBRESOURCE_FOOTPRINT upY, upC;
static BYTE* uploadAt = nullptr;
static int now = 0;
static UINT64 frames = 0;
static std::vector<BYTE> thumb;

static void create() {
  const int w = cfg.inW, h = cfg.inH;
  if (w < 64 || h < 64 || w > 7680 || h > 4320 || (w | h | cfg.outW | cfg.outH) & 1 || cfg.outW < w || cfg.outH < h || cfg.outW > 7680 || cfg.outH > 4320)
    die("Sizes must be even, up to 7680x4320, and the output at least the input's size.");
  lumaIn = texture(w, h, DXGI_FORMAT_R8_UNORM);
  chromaIn = texture(w / 2, h / 2, DXGI_FORMAT_R8G8_UNORM);
  colour = texture(w, h, DXGI_FORMAT_R8G8B8A8_UNORM);
  shifted = texture(w, h, DXGI_FORMAT_R8G8B8A8_UNORM);
  neural = texture(w, h, DXGI_FORMAT_R8G8B8A8_UNORM);
  for (int i = 0; i < 2; i++)
    for (int l = 0; l <= LEVELS; l++) luma[i][l] = texture(std::max(1, w >> l), std::max(1, h >> l), DXGI_FORMAT_R8_UNORM);
  for (int l = 0; l < LEVELS; l++) flow[l] = texture(((w >> (l + 1)) + 3) / 4, ((h >> (l + 1)) + 3) / 4, DXGI_FORMAT_R16G16_FLOAT);
  mvec = texture(w, h, DXGI_FORMAT_R16G16_FLOAT);
  depth = texture(w, h, DXGI_FORMAT_R32_FLOAT);
  scaled = texture(cfg.outW, cfg.outH, DXGI_FORMAT_R8G8B8A8_UNORM);
  for (auto& s : shown) s = texture(cfg.outW, cfg.outH, DXGI_FORMAT_R8G8B8A8_UNORM);
  made = texture(cfg.outW, cfg.outH, DXGI_FORMAT_R8G8B8A8_UNORM);
  D3D12_RESOURCE_DESC dy = lumaIn.r->GetDesc(), dc = chromaIn.r->GetDesc();
  UINT64 sy, sc;
  dev->GetCopyableFootprints(&dy, 0, 1, 0, &upY, nullptr, nullptr, &sy);
  UINT64 at = (sy + 511) & ~511ull;
  dev->GetCopyableFootprints(&dc, 0, 1, at, &upC, nullptr, nullptr, &sc);
  upload = buffer(at + sc, D3D12_HEAP_TYPE_UPLOAD);
  hr(upload->Map(0, nullptr, (void**)&uploadAt), "upload");
  frames = 0;
  thumb.clear();
}
static void createSr() {
  if (srFeature) { flush(); ngxRelease(srFeature); srFeature = nullptr; }
  if (!cfg.sr) return;
  if (!srParams) ngx(ngxAllocate(&srParams), "DLSS parameters");
  NgxParams* p = srParams;
  // The mode follows from the sizes; the model preset is set for all of them.
  float ratio = (float)cfg.inW / cfg.outW;
  int mode = ratio > 0.99f ? 5 /*DLAA*/ : ratio > 0.62f ? 2 /*Quality*/ : ratio > 0.54f ? 1 /*Balanced*/ : ratio > 0.4f ? 0 /*Performance*/ : 3 /*Ultra Performance*/;
  p->Set("CreationNodeMask", 1u);
  p->Set("VisibilityNodeMask", 1u);
  p->Set("Width", (unsigned)cfg.inW);
  p->Set("Height", (unsigned)cfg.inH);
  p->Set("OutWidth", (unsigned)cfg.outW);
  p->Set("OutHeight", (unsigned)cfg.outH);
  p->Set("PerfQualityValue", mode);
  p->Set("DLSS.Feature.Create.Flags", 2 /*motion at the input's size*/);
  p->Set("DLSS.Enable.Output.Subrects", 0);
  for (const char* m : {"DLAA", "Quality", "Balanced", "Performance", "UltraPerformance", "UltraQuality"})
    p->Set((std::string("DLSS.Hint.Render.Preset.") + m).c_str(), (unsigned)cfg.preset);
  ngx(ngxCreate(cl.Get(), NGX_SUPER_SAMPLING, p, &srFeature), "Creating DLSS Super Resolution");
  flush();
  frames = 0;
}
/** DLSS 5 redraws the picture at the input's size, before the upscale: cheaper, and its motion is in the same pixels. */
static void createNr() {
  if (nrFeature) { flush(); ngxRelease(nrFeature); nrFeature = nullptr; }
  if (!cfg.nr) return;
  if (!nrParams) ngx(ngxAllocate(&nrParams), "DLSS parameters");
  NgxParams* p = nrParams;
  p->Set("CreationNodeMask", 1u);
  p->Set("VisibilityNodeMask", 1u);
  for (const char* k : {"Width", "OutWidth", "DLSSNR.Width"}) p->Set(k, (unsigned)cfg.inW);
  for (const char* k : {"Height", "OutHeight", "DLSSNR.Height"}) p->Set(k, (unsigned)cfg.inH);
  p->Set("DLSSNR.ScalingRatio", 1.f);
  p->Set("DLSSNR.Hint.Render.Preset", 0u);
  ngx(ngxCreate(cl.Get(), NGX_NEURAL_RENDERING, p, &nrFeature), "Creating DLSS 5");
  flush();
  frames = 0;
}
static void createFg() {
  if (fgFeature) { flush(); ngxRelease(fgFeature); fgFeature = nullptr; }
  if (!cfg.fg) return;
  if (!fgParams) ngx(ngxAllocate(&fgParams), "DLSS parameters");
  NgxParams* p = fgParams;
  p->Set("CreationNodeMask", 1u);
  p->Set("VisibilityNodeMask", 1u);
  p->Set("Width", (unsigned)cfg.outW);
  p->Set("Height", (unsigned)cfg.outH);
  p->Set("DLSSG.BackbufferFormat", (unsigned)DXGI_FORMAT_R8G8B8A8_UNORM);
  p->Set("DLSSG.InternalWidth", (unsigned)cfg.inW);
  p->Set("DLSSG.InternalHeight", (unsigned)cfg.inH);
  p->Set("DLSSG.DynamicResolution", 0u);
  ngx(ngxCreate(cl.Get(), NGX_FRAME_GENERATION, p, &fgFeature), "Creating DLSS Frame Generation");
  flush();
}

enum Change { SAME, MOVED, CUT };
/**
 * What changed since the last frame that was different, from every 8th pixel's luma. CUT: nothing carries over. SAME: the
 * game draws 30 frames a second into a 60 Hz signal, so every other frame is a repeat; frames are only made between
 * different ones, or the motion would go in fits and starts.
 */
static Change changeOf(const BYTE* y) {
  std::vector<BYTE> t;
  t.reserve(size_t(cfg.inW / 8 + 1) * (cfg.inH / 8 + 1));
  for (int r = 4; r < cfg.inH; r += 8)
    for (int c = 4; c < cfg.inW; c += 8) t.push_back(y[size_t(r) * cfg.inW + c]);
  static size_t usual = 0; // how much changed the last time something did
  static bool skipped = false;
  if (thumb.size() != t.size()) { thumb.swap(t); usual = 0; return CUT; }
  size_t sum = 0, moved = 0;
  for (size_t i = 0; i < t.size(); i++) {
    int d = abs(int(t[i]) - thumb[i]);
    sum += d;
    moved += d > 24;
  }
  // Compression makes repeats differ a little, more the more moves (measured on recordings: up to 42 of these pixels,
  // against 310 and up for new frames). A small change is let go only once in a row, so a cursor is never missed.
  if (moved < 4 || (!skipped && moved < std::min(t.size() / 500, usual / 6))) { skipped = true; return SAME; }
  skipped = false;
  usual = moved;
  thumb.swap(t);
  return sum > 30 * thumb.size() ? CUT : MOVED;
}
/** One NV12 frame in; `shown[now]` is the result, `shown[now ^ 1]` the one before. */
static void process(const BYTE* nv12, bool cut) {
  const int w = cfg.inW, h = cfg.inH;
  cut |= frames == 0;
  now ^= 1;
  for (int r = 0; r < h; r++) memcpy(uploadAt + upY.Offset + size_t(r) * upY.Footprint.RowPitch, nv12 + size_t(r) * w, w);
  for (int r = 0; r < h / 2; r++) memcpy(uploadAt + upC.Offset + size_t(r) * upC.Footprint.RowPitch, nv12 + size_t(w) * h + size_t(r) * w, w);
  auto copyIn = [&](Tex& t, const D3D12_PLACED_SUBRESOURCE_FOOTPRINT& fp) {
    to(t, D3D12_RESOURCE_STATE_COPY_DEST);
    D3D12_TEXTURE_COPY_LOCATION d = {t.r.Get(), D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX}, s = {upload.Get(), D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT};
    s.PlacedFootprint = fp;
    cl->CopyTextureRegion(&d, 0, 0, 0, &s, nullptr);
  };
  copyIn(lumaIn, upY);
  copyIn(chromaIn, upC);
  run("FromNv12", {{1.f / w, 1.f / h, 0, 0, cfg.kr, cfg.kb, cfg.full}}, {&lumaIn, &chromaIn}, {&colour}, w, h);

  const bool needMotion = cfg.sr || cfg.fg || cfg.nr;
  if (needMotion) {
    Tex* cur = luma[now];
    Tex* old = luma[now ^ 1];
    run("Half", {{1.f / w, 1.f / h}}, {&lumaIn}, {&cur[0]}, w, h); // level 0: the same size, a copy
    for (int l = 1; l <= LEVELS; l++) run("Half", {{1.f / cur[l].w, 1.f / cur[l].h}}, {&cur[l - 1]}, {&cur[l]}, cur[l].w, cur[l].h);
    if (cfg.motion && !cut) {
      for (int l = LEVELS; l >= 1; l--) {
        Tex& f = flow[l - 1];
        run("Flow", {{(float)cur[l].w, (float)cur[l].h, l == LEVELS ? 7.f : 2.f, l == LEVELS ? 0.f : 1.f, l == 1 ? 1.f : 0.f}},
            {&cur[l], &old[l], l == LEVELS ? nullptr : &flow[l]}, {&f}, f.w, f.h);
      }
      run("Spread", {{(float)w, (float)h}}, {&cur[0], &old[0], &flow[0]}, {&mvec}, w, h);
    } else {
      // No motion: an empty source reads as zeros.
      run("Sharpen", {{1.f / w, 1.f / h}}, {nullptr}, {&mvec}, w, h);
    }
    if (frames == 0) run("Sharpen", {{1.f / w, 1.f / h}}, {nullptr}, {&depth}, w, h); // flat
  }
  Tex* result = &colour;
  if (nrFeature) {
    to(colour, READ), to(mvec, READ), to(depth, READ), to(neural, WRITE);
    NgxParams* p = nrParams;
    p->Set("DLSSNR.Color", colour.r.Get());
    p->Set("DLSSNR.Output", neural.r.Get());
    p->Set("DLSSNR.MVec", mvec.r.Get());
    p->Set("DLSSNR.Depth", depth.r.Get());
    for (const char* k : {"Color", "Output", "MVec", "Depth"}) {
      std::string s = std::string("DLSSNR.") + k + "Subrect";
      p->Set((s + "BaseX").c_str(), 0u);
      p->Set((s + "BaseY").c_str(), 0u);
      p->Set((s + "Width").c_str(), (unsigned)w);
      p->Set((s + "Height").c_str(), (unsigned)h);
    }
    p->Set("DLSSNR.MVecScaleX", 1.f);
    p->Set("DLSSNR.MVecScaleY", 1.f);
    p->Set("DLSSNR.DepthInverted", 0u);
    p->Set("DLSSNR.Enabled", 1u);
    p->Set("DLSSNR.Reset", cut ? 1u : 0u);
    p->Set("DLSSNR.UseAutoMask", cfg.nrMask ? 1u : 0u);
    p->Set("DLSSNR.UICorrection", 0u);
    p->Set("DLSSNR.Style", cfg.nrStyle);
    p->Set("DLSSNR.Intensity", cfg.nrIntensity);
    p->Set("DLSSNR.LocalToneStrength", cfg.nrTone);
    p->Set("DLSSNR.LocalStructureStrength", cfg.nrStructure);
    p->Set("DLSSNR.SkinStructureStrength", cfg.nrSkin);
    ngx(ngxEvaluate(cl.Get(), nrFeature, p, nullptr), "DLSS 5");
    result = &neural;
  }
  if (srFeature) {
    // A Halton (2, 3) sequence, as games shake the camera; longer the more it upscales. (The sign was measured: this
    // way is up to 2 dB closer to the original than no shake, the other way is worse than none.)
    auto halton = [](UINT64 i, int b) { float f = 1, r = 0; for (; i; i /= b) f /= b, r += f * (i % b); return r - 0.5f; };
    float up = (float)cfg.outW / w;
    UINT64 phase = frames % UINT64(8 * up * up + 0.5f) + 1;
    float jx = halton(phase, 2), jy = halton(phase, 3);
    run("Shift", {{1.f / w, 1.f / h, -jx, -jy}}, {result}, {&shifted}, w, h);
    to(shifted, READ), to(mvec, READ), to(depth, READ), to(scaled, WRITE);
    NgxParams* p = srParams;
    p->Set("Color", shifted.r.Get());
    p->Set("Output", scaled.r.Get());
    p->Set("Depth", depth.r.Get());
    p->Set("MotionVectors", mvec.r.Get());
    p->Set("Jitter.Offset.X", jx);
    p->Set("Jitter.Offset.Y", jy);
    p->Set("MV.Scale.X", 1.f);
    p->Set("MV.Scale.Y", 1.f);
    p->Set("Sharpness", 0.f);
    p->Set("Reset", cut ? 1 : 0);
    p->Set("DLSS.Render.Subrect.Dimensions.Width", (unsigned)w);
    p->Set("DLSS.Render.Subrect.Dimensions.Height", (unsigned)h);
    p->Set("DLSS.Pre.Exposure", 1.f);
    p->Set("DLSS.Exposure.Scale", 1.f);
    ngx(ngxEvaluate(cl.Get(), srFeature, p, nullptr), "DLSS Super Resolution");
    result = &scaled;
  }
  run("Sharpen", {{1.f / cfg.outW, 1.f / cfg.outH, cfg.sharpen}}, {result}, {&shown[now]}, cfg.outW, cfg.outH);
  frames++;
}
/** The frame `index` of `count` between the last one and this, into `made`. */
static void generate(int index, int count, bool reset) {
  static float identity[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  static float viewToClip[16], clipToView[16];
  const float n = 0.1f, f = 1000.f, fov = 1.0f, aspect = (float)cfg.outW / cfg.outH, ys = 1 / tanf(fov / 2), xs = ys / aspect, q = f / (f - n);
  float v2c[16] = {xs, 0, 0, 0, 0, ys, 0, 0, 0, 0, q, 1, 0, 0, -n * q, 0};
  float c2v[16] = {1 / xs, 0, 0, 0, 0, 1 / ys, 0, 0, 0, 0, 0, -1 / (n * q), 0, 0, 1, 1 / n};
  memcpy(viewToClip, v2c, sizeof v2c);
  memcpy(clipToView, c2v, sizeof c2v);
  to(shown[now], READ), to(mvec, READ), to(depth, READ), to(made, WRITE);
  NgxParams* p = fgParams;
  p->Set("DLSSG.Backbuffer", shown[now].r.Get());
  p->Set("DLSSG.MVecs", mvec.r.Get());
  p->Set("DLSSG.Depth", depth.r.Get());
  p->Set("DLSSG.OutputInterpolated", made.r.Get());
  p->Set("DLSSG.MultiFrameCount", (unsigned)count);
  p->Set("DLSSG.MultiFrameIndex", (unsigned)index);
  p->Set("DLSSG.MvecScaleX", 1.f);
  p->Set("DLSSG.MvecScaleY", 1.f);
  p->Set("DLSSG.CameraViewToClip", (void*)viewToClip);
  p->Set("DLSSG.ClipToCameraView", (void*)clipToView);
  p->Set("DLSSG.ClipToLensClip", (void*)identity);
  p->Set("DLSSG.ClipToPrevClip", (void*)identity);
  p->Set("DLSSG.PrevClipToClip", (void*)identity);
  for (const char* k : {"JitterOffsetX", "JitterOffsetY", "CameraPinholeOffsetX", "CameraPinholeOffsetY", "CameraPosX", "CameraPosY", "CameraPosZ",
                        "CameraUpX", "CameraUpZ", "CameraRightY", "CameraRightZ", "CameraFwdX", "CameraFwdY"})
    p->Set((std::string("DLSSG.") + k).c_str(), 0.f);
  p->Set("DLSSG.CameraUpY", 1.f);
  p->Set("DLSSG.CameraRightX", 1.f);
  p->Set("DLSSG.CameraFwdZ", 1.f);
  p->Set("DLSSG.CameraNear", n);
  p->Set("DLSSG.CameraFar", f);
  p->Set("DLSSG.CameraFOV", fov);
  p->Set("DLSSG.CameraAspectRatio", aspect);
  for (const char* k : {"ColorBuffersHDR", "DepthInverted", "MvecJittered", "MvecDilated", "NotRenderingGameFrames", "OrthoProjection", "EvalFlags"})
    p->Set((std::string("DLSSG.") + k).c_str(), 0u);
  p->Set("DLSSG.CameraMotionIncluded", 1u);
  p->Set("DLSSG.Reset", reset ? 1u : 0u);
  ngx(ngxEvaluate(cl.Get(), fgFeature, p, nullptr), "DLSS Frame Generation");
  to(made, WRITE);
}

// ---- in and out ------------------------------------------------------------------------------------------------------
static bool readAll(void* to, size_t n) { return fread(to, 1, n, stdin) == n; }
static size_t frameBytes() { return size_t(cfg.inW) * cfg.inH * 3 / 2; }

/** Steps to move over `places` output frames in: all of them, or evenly every 2nd / 3rd when the GPU can't make that many. */
static int stepsFor(int places) {
  static const int most = std::max(1, cap("DLSSG.MultiFrameCountMax")) + 1;
  int n = places;
  while (n > most || places % n) n--;
  return n;
}

/** Makes the frames between the last one and this. Run for every frame, even with none to make: DLSS keeps the last frame it was given. */
template <class F> static void between(int steps, bool cut, F each) {
  if (!cfg.fg) return;
  if (steps < 2) return generate(1, 1, cut);
  for (int i = 1; i < steps; i++) generate(i, steps - 1, cut), each(i);
}

/** Brings finished pictures back from the GPU as NV12 (limited range), into `out`. */
struct ReadBack {
  Tex y = texture(cfg.outW, cfg.outH, DXGI_FORMAT_R8_UNORM), c = texture(cfg.outW / 2, cfg.outH / 2, DXGI_FORMAT_R8G8_UNORM);
  D3D12_PLACED_SUBRESOURCE_FOOTPRINT fy, fc;
  ComPtr<ID3D12Resource> back;
  BYTE* mem;
  std::vector<BYTE> out = std::vector<BYTE>(size_t(cfg.outW) * cfg.outH * 3 / 2);
  ReadBack() {
    D3D12_RESOURCE_DESC dy = y.r->GetDesc(), dc = c.r->GetDesc();
    UINT64 sy, sc;
    dev->GetCopyableFootprints(&dy, 0, 1, 0, &fy, nullptr, nullptr, &sy);
    UINT64 at = (sy + 511) & ~511ull;
    dev->GetCopyableFootprints(&dc, 0, 1, at, &fc, nullptr, nullptr, &sc);
    back = buffer(at + sc, D3D12_HEAP_TYPE_READBACK);
    hr(back->Map(0, nullptr, (void**)&mem), "readback");
  }
  void get(Tex& t) {
    run("ToLuma", {{0, 0, 0, 0, cfg.kr, cfg.kb}}, {&t}, {&y}, cfg.outW, cfg.outH);
    run("ToChroma", {{1.f / cfg.outW, 1.f / cfg.outH, 0, 0, cfg.kr, cfg.kb}}, {&t}, {nullptr, &c}, cfg.outW / 2, cfg.outH / 2);
    for (auto [tex, fp] : {std::pair{&y, &fy}, std::pair{&c, &fc}}) {
      to(*tex, D3D12_RESOURCE_STATE_COPY_SOURCE);
      D3D12_TEXTURE_COPY_LOCATION d = {back.Get(), D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT}, s = {tex->r.Get(), D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX};
      d.PlacedFootprint = *fp;
      cl->CopyTextureRegion(&d, 0, 0, 0, &s, nullptr);
    }
    flush();
    for (int r = 0; r < cfg.outH; r++) memcpy(&out[size_t(r) * cfg.outW], mem + fy.Offset + size_t(r) * fy.Footprint.RowPitch, cfg.outW);
    for (int r = 0; r < cfg.outH / 2; r++) memcpy(&out[size_t(cfg.outH + r) * cfg.outW], mem + fc.Offset + size_t(r) * fc.Footprint.RowPitch, cfg.outW);
  }
};

static int exportFrames() {
  ReadBack rb;
  std::vector<BYTE> in(frameBytes());
  auto send = [&](Tex& t) {
    rb.get(t);
    if (fwrite(rb.out.data(), 1, rb.out.size(), stdout) != rb.out.size()) die("The encoder stopped.");
  };
  // Every input frame gives exactly `rate` output frames, so the video keeps its length and stays with its sound: a
  // different frame that comes after `gap` input frames fills the gap * rate places since the last one.
  const int rate = std::max(1, cfg.fg);
  int gap = 0;
  while (readAll(in.data(), in.size())) {
    Change change = changeOf(in.data());
    gap++;
    if (change == SAME) continue;
    process(in.data(), change == CUT);
    // Moving over two input frames' worth at most (a 30 fps game at 60 Hz); before that it was still.
    int places = gap * rate, moving = cfg.fg && change == MOVED ? std::min(gap, 2) * rate : 1, steps = stepsFor(moving);
    for (int i = moving; i < places; i++) send(shown[now ^ 1]);
    between(steps, change == CUT, [&](int) { for (int n = 0; n < moving / steps; n++) send(made); });
    for (int n = 0; n < moving / steps; n++) send(shown[now]);
    gap = 0;
  }
  for (int i = 0; i < gap * rate; i++) send(shown[now]); // still to the end
  fflush(stdout);
  return 0;
}

/**
 * Waits for the page to fetch its frames, and gives the connection. Straight from here to the page, because 4K at 120 is 1.5 GB
 * a second: passing it on through the app's main process managed a third of that. Only this computer can connect, and only the
 * page knows the token.
 */
static SOCKET connectPage() {
  WSADATA wsa;
  WSAStartup(MAKEWORD(2, 2), &wsa);
  SOCKET door = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  sockaddr_in at = {AF_INET};
  at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  int n = sizeof at;
  if (cfg.token.empty() || bind(door, (sockaddr*)&at, n) || listen(door, 4) || getsockname(door, (sockaddr*)&at, &n)) die("Can't open a connection to the app.");
  printf("%d\n", ntohs(at.sin_port));
  fflush(stdout);
  for (;;) {
    SOCKET s = accept(door, nullptr, nullptr);
    if (s == INVALID_SOCKET) die("Can't open a connection to the app.");
    DWORD wait = 1000; // ms
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (char*)&wait, sizeof wait);
    std::string ask;
    char b[2048];
    while (ask.size() < 16384 && ask.find("\r\n\r\n") == std::string::npos && (n = recv(s, b, sizeof b, 0)) > 0) ask.append(b, n);
    bool ok = ask.rfind("GET /" + cfg.token + " ", 0) == 0;
    const char* r = ok ? "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
                       : "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    send(s, r, (int)strlen(r), 0);
    if (!ok) { closesocket(s); continue; }
    closesocket(door);
    int room = 4 << 20;
    setsockopt(s, SOL_SOCKET, SO_SNDBUF, (char*)&room, sizeof room);
    return s;
  }
}

static int live() {
  // Through ordinary memory, not shared GPU textures: those hung the graphics driver once the app had a second window.
  ReadBack rb;
  SOCKET page = connectPage();
  auto put = [&](const void* p, size_t n) {
    for (int k; n; p = (const char*)p + k, n -= k)
      if ((k = ::send(page, (const char*)p, (int)n, 0)) <= 0) die("The app stopped listening.");
  };
  LARGE_INTEGER hz, t0, t1, last{}; // last: when the last different frame came
  QueryPerformanceFrequency(&hz);
  auto send = [&](Tex& t, int at, int of, int gap) {
    rb.get(t);
    QueryPerformanceCounter(&t1);
    struct { UINT32 len, at, of, gap; float ms; } head = {(UINT32)rb.out.size(), (UINT32)at, (UINT32)of, (UINT32)gap, float(1000.0 * (t1.QuadPart - t0.QuadPart) / hz.QuadPart)};
    put(&head, sizeof head);
    put(rb.out.data(), rb.out.size());
  };
  std::vector<BYTE> msg;
  int gap = 0;
  for (;;) {
    BYTE head[5];
    if (!readAll(head, 5)) return 0;
    UINT32 len;
    memcpy(&len, head + 1, 4);
    if (len > 64u << 20) die("Bad message.");
    msg.resize(len);
    if (len && !readAll(msg.data(), len)) return 0;
    if (head[0] == 'S') {
      Settings old = cfg;
      std::string all(msg.begin(), msg.end());
      for (size_t a = 0; a < all.size();) {
        size_t b = std::min(all.find(' ', a), all.size());
        std::string kv = all.substr(a, b - a);
        if (kv.rfind("dll=", 0) && kv.rfind("token=", 0) && kv.rfind("in=", 0) && kv.rfind("out=", 0)) cfg.set(kv); // sizes need a new process
        a = b + 1;
      }
      if (old.sr != cfg.sr || old.preset != cfg.preset) createSr();
      if (old.fg != cfg.fg) createFg();
      if (old.nr != cfg.nr) createNr();
      thumb.clear(); // start afresh: shows the change even on a still picture
    } else if (head[0] == 'F' && len == frameBytes()) {
      QueryPerformanceCounter(&t0);
      Change change = changeOf(msg.data());
      gap++;
      if (change == SAME) continue;
      process(msg.data(), change == CUT);
      // The page can't always send every frame (a replay's come from the graphics card, about half get here): go by the clock too.
      gap = std::clamp(int(std::lround(60.0 * (t0.QuadPart - last.QuadPart) / hz.QuadPart)), std::min(gap, 2), 2);
      last = t0;
      int of = cfg.fg && change == MOVED ? stepsFor(gap * cfg.fg) : 1;
      between(of, change == CUT, [&](int i) { send(made, i, of, gap); });
      send(shown[now], of, of, gap);
      gap = 0;
    } else die("Bad message.");
  }
}

int main(int argc, char** argv) {
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  std::string mode = argc > 1 ? argv[1] : "";
  int wargc;
  wchar_t** wargv = CommandLineToArgvW(GetCommandLineW(), &wargc); // UTF-8 whatever the system's code page (folder names)
  for (int i = 2; i < wargc; i++) {
    int n = WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, nullptr, 0, nullptr, nullptr);
    std::string s(n, 0);
    WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, s.data(), n, nullptr, nullptr);
    s.resize(n - 1);
    cfg.set(s);
  }
  std::string srDll = dllState(L"nvngx_dlss.dll"), fgDll = dllState(L"nvngx_dlssg.dll"), nrDll = dllState(L"nvngx_dlssnr.dll"), bad = badDll(), why;
  bool ready = openDevice();
  if (!ready) why = "No NVIDIA graphics card found.";
  if (ready && !bad.empty()) ready = false, why = bad + " isn't as NVIDIA signed it. Replace or remove it: DLSS stays off while it's in the folder.";
  else if (ready && srDll == "ok") ready = openNgx(why);
  else if (ready) ready = false, why = "DLSS's DLLs aren't included. Put nvngx_dlss.dll (and nvngx_dlssg.dll for Frame Generation) in the DLSS folder and restart the app.";
  if (mode == "--probe") {
    int maxFg = ready && fgDll == "ok" && cap("FrameGeneration.Available") ? std::max(1, cap("DLSSG.MultiFrameCountMax")) + 1 : 1;
    printf("{\"gpu\":\"%s\",\"superResolution\":%s,\"frameGeneration\":%d,\"neural\":%s,\"dlls\":{\"dlss\":\"%s\",\"dlssg\":\"%s\",\"dlssnr\":\"%s\"},\"reason\":\"%s\"}\n", gpuName.c_str(),
           ready && cap("SuperSampling.Available") ? "true" : "false", maxFg, ready && nrDll == "ok" && cap("DLSSNR.Available") ? "true" : "false", srDll.c_str(), fgDll.c_str(), nrDll.c_str(), why.c_str());
    fflush(stdout);
    TerminateProcess(GetCurrentProcess(), 0);
  }
  if (mode != "--export" && mode != "--live") die("usage: profeye-dlss --probe | --export | --live key=value ...");
  if (!ready) die(why);
  if (cfg.fg && fgDll != "ok") die("nvngx_dlssg.dll is missing, or isn't as NVIDIA signed it.");
  if (cfg.nr && nrDll != "ok") die("DLSS 5 needs your own nvngx_dlssnr.dll in the DLSS folder.");
  setUp();
  create();
  createSr();
  createFg();
  createNr();
  int code = mode == "--live" ? live() : exportFrames();
  TerminateProcess(GetCurrentProcess(), code);
}

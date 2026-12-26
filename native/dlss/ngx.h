// The few NVIDIA NGX declarations the helper needs. The entry points are looked up by name in the driver's own
// _nvngx.dll, so no SDK or import library is needed to build. The order of the virtual functions is the ABI: keep it.
#pragma once
#include <d3d12.h>
struct ID3D11Resource;

using NgxResult = unsigned int;
inline bool ngxOk(NgxResult r) { return (r & 0xFFF00000u) != 0xBAD00000u; }

struct NgxParams {
  virtual void Set(const char*, unsigned long long) = 0;
  virtual void Set(const char*, float) = 0;
  virtual void Set(const char*, double) = 0;
  virtual void Set(const char*, unsigned int) = 0;
  virtual void Set(const char*, int) = 0;
  virtual void Set(const char*, ID3D11Resource*) = 0;
  virtual void Set(const char*, ID3D12Resource*) = 0;
  virtual void Set(const char*, void*) = 0;
  virtual NgxResult Get(const char*, unsigned long long*) const = 0;
  virtual NgxResult Get(const char*, float*) const = 0;
  virtual NgxResult Get(const char*, double*) const = 0;
  virtual NgxResult Get(const char*, unsigned int*) const = 0;
  virtual NgxResult Get(const char*, int*) const = 0;
  virtual NgxResult Get(const char*, ID3D11Resource**) const = 0;
  virtual NgxResult Get(const char*, ID3D12Resource**) const = 0;
  virtual NgxResult Get(const char*, void**) const = 0;
  virtual void Reset() = 0;
};
struct NgxHandle { unsigned int id; };
struct NgxCommonInfo {
  const wchar_t* const* paths; unsigned int pathCount; // folders searched for nvngx_dlss*.dll
  void* internal;
  void(__cdecl* log)(const char*, int, int); int logLevel; bool onlyThisLog;
};
enum { NGX_SUPER_SAMPLING = 1, NGX_FRAME_GENERATION = 11, NGX_NEURAL_RENDERING = 18 };
enum { NGX_SDK_VERSION = 0x15 };

using PfnInit = NgxResult(__cdecl*)(const char* project, int engine, const char* engineVersion, const wchar_t* dataPath,
                                    ID3D12Device*, int sdk, const NgxCommonInfo*);
using PfnGetParams = NgxResult(__cdecl*)(NgxParams**);
using PfnCreate = NgxResult(__cdecl*)(ID3D12GraphicsCommandList*, int feature, NgxParams*, NgxHandle**);
using PfnEvaluate = NgxResult(__cdecl*)(ID3D12GraphicsCommandList*, const NgxHandle*, const NgxParams*, void* progress);
using PfnRelease = NgxResult(__cdecl*)(NgxHandle*);

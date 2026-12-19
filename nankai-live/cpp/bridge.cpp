#include "engine.h"

#include <cstddef>
#include <string>
#include <vector>

// 一个 WebAssembly 实例对应一个调度现场。JS 只持有地址，不负责释放 C++ 对象。
namespace {
Engine engine;
std::vector<char> input;
std::string output;
}

// len 包含 UTF-8 末尾的空字符。复用缓冲区，避免每一帧都申请新的堆空间。
extern "C" char* alloc(std::size_t len) {
    input.resize(len);
    return input.data();
}

// 返回值由 output 持有，下一次 run 前由 JS 同步读取。
extern "C" const char* run(const char* ptr) {
    if (input.empty() || ptr != input.data() || input.back() != '\0')
        return R"({"ok":false,"error":"请求缓冲区无效"})";
    auto request = nlohmann::json::parse(ptr, ptr + input.size() - 1, nullptr, false);
    if (!request.is_object())
        return R"({"ok":false,"error":"请求格式无效"})";
    output = engine.run(request).dump();
    return output.c_str();
}

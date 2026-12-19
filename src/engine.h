#pragma once

#include <memory>
#include "json.hpp"

// 每个 Engine 持有独立的校园、订单和模拟时钟。浏览器和原生测试共用此入口。
class Engine {
public:
    Engine();
    ~Engine();
    Engine(const Engine&) = delete;
    Engine& operator=(const Engine&) = delete;
    nlohmann::json run(const nlohmann::json& request);

private:
    struct World;
    std::unique_ptr<World> world;
};

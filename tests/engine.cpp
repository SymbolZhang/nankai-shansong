#include "../src/engine.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <limits>
#include <set>
#include <vector>

using Json = nlohmann::json;

// Release 模式通常定义了 NDEBUG，测试不能依赖 assert。
static void check(bool condition, int line) {
    if (!condition) {
        std::cerr << "Check failed at tests/engine.cpp:" << line << '\n';
        std::exit(1);
    }
}
#define CHECK(expr) check((expr), __LINE__)

static bool closeEnough(double a, double b) { return std::abs(a - b) < 1e-5; }

static Json sample() {
    return Json::parse(R"({
        "nodes":[[0,0],[100,0],[500,0],[500,200],[0,200]],
        "edges":[[0,1],[1,2],[2,3],[3,4],[4,0]],
        "pois":[{"name":"南门","kind":"校门","node":0},
                {"name":"一食堂","kind":"商家","node":1},
                {"name":"学生活动中心","kind":"教学","node":2},
                {"name":"学生公寓A座","kind":"宿舍","node":3},
                {"name":"学生公寓B座","kind":"宿舍","node":4}]
    })");
}

static int createOrder(Engine& e, int from, int to) {
    auto reply = e.run({{"op","generate"}, {"from",from}, {"to",to}});
    CHECK(reply.contains("id"));
    return reply["id"];
}

static void testExample() {
    Engine e;
    CHECK(e.run({{"op","state"}}).contains("error"));
    Json init = {{"op","init"}, {"campus",sample()}, {"start",0}, {"seed",21}};
    Json state = e.run(init);
    CHECK(state["offers"].size() == 8 && state["riders"].size() == 5);
    CHECK(state["now"] == 41400);
    CHECK(e.run(init) == state);

    Json invalid = init;
    invalid["campus"]["edges"] = {{0,1}};
    CHECK(e.run(invalid).contains("error"));
    CHECK(e.run({{"op","state"}}) == state); // 失败的重置不会破坏原会话
    CHECK(e.run({{"op","route"}, {"from",-1}, {"to",2}}).contains("error"));
    CHECK(e.run({{"op","tick"}, {"dt",3601}}).contains("error"));
    auto route = e.run({{"op","route"}, {"from",0}, {"to",2}});
    CHECK(route["distance"] == 500 && route["eta"] == 125);
    CHECK(route["route"].size() == 3 && route["route"][1][0] == 100);
    CHECK(e.run({{"op","search"}, {"q","a 座"}})["ids"] == Json::array({3}));
    CHECK(e.run({{"op","search"}, {"q","公寓"}})["ids"].size() == 2);
    CHECK(e.run({{"op","search"}, {"q","宿舍"}})["ids"].size() == 2);

    int first = createOrder(e, 1, 2);
    e.run({{"op","online"}, {"value",false}});
    CHECK(e.run({{"op","accept"}, {"id",first}}).contains("error"));
    e.run({{"op","online"}, {"value",true}});
    auto preview = e.run({{"op","preview"}, {"id",first}});
    CHECK(preview["plans"] == 1 && preview["distance"] == 500);
    state = e.run({{"op","accept"}, {"id",first}});
    CHECK(state["riders"][0]["route"] == preview["route"]);
    CHECK(e.run({{"op","accept"}, {"id",first}}).contains("error"));
    state = e.run({{"op","tick"}, {"dt",10.25}});
    CHECK(closeEnough(state["riders"][0]["x"], 41));
    int second = createOrder(e, 0, 1);
    preview = e.run({{"op","preview"}, {"id",second}});
    CHECK(preview["plans"] == 6);
    CHECK(preview["route"][1][0] == 0); // 途中接单后先折返南门，不能瞬移
    state = e.run({{"op","accept"}, {"id",second}});
    CHECK(closeEnough(state["riders"][0]["x"], 41));
    int third = createOrder(e, 4, 3);
    preview = e.run({{"op","preview"}, {"id",third}});
    CHECK(preview["plans"] == 90);
    state = e.run({{"op","accept"}, {"id",third}});
    CHECK(state["riders"][0]["orders"].size() == 3);
    CHECK(state["riders"][0]["route"] == preview["route"]);
    CHECK(e.run({{"op","accept"}, {"id",state["offers"][0]["id"]}}).contains("error"));

    auto me = state["riders"][0];
    double total = 0;
    for (auto& order : me["orders"]) total += order["fee"].get<double>();
    state = e.run({{"op","tick"}, {"dt",me["eta"]}});
    CHECK(state["history"].size() == 3);
    CHECK(state["riders"][0]["orders"].empty());
    CHECK(closeEnough(state["riders"][0]["income"], total));
    for (auto& order : state["history"]) {
        CHECK(order["status"] == "done");
        CHECK(order["finished"] <= state["now"].get<double>() + 1e-6);
    }

    int skipped = state["offers"][0]["id"];
    state = e.run({{"op","skip"}, {"id",skipped}});
    CHECK(e.run({{"op","accept"}, {"id",skipped}}).contains("error"));
    int old = state["offers"][0]["id"];
    state = e.run({{"op","tick"}, {"dt",1000}});
    CHECK(e.run({{"op","accept"}, {"id",old}}).contains("error"));
    CHECK(state["expired"] > 0);
    for (int i = int(state["offers"].size()); i < 20; ++i) createOrder(e, 1, 2);
    CHECK(e.run({{"op","generate"}}).contains("error"));

    e.run(init);
    auto once = e.run({{"op","tick"}, {"dt",3600}});
    e.run(init);
    for (int i = 0; i < 360; ++i)
        CHECK(e.run({{"op","tick"}, {"dt",10}, {"silent",true}}).empty());
    auto many = e.run({{"op","state"}});
    CHECK(once["generated"] == many["generated"] && once["expired"] == many["expired"]);
    for (int i = 0; i < 5; ++i) {
        CHECK(once["riders"][i]["count"] == many["riders"][i]["count"]);
        CHECK(closeEnough(once["riders"][i]["x"], many["riders"][i]["x"]));
    }
}

// 独立校验器。只用于小规模测试，避免运行时为每个节点维护全对距离表。
static void compareWithFloyd(const Json& campus) {
    Engine e;
    CHECK(!e.run({{"op","init"}, {"campus",campus}}).contains("error"));
    const auto& nodes = campus["nodes"];
    const auto& sites = campus["pois"];
    int n = int(nodes.size());
    if (n > 1000) return;
    const double inf = std::numeric_limits<double>::infinity();
    std::vector<std::vector<double>> d(n, std::vector<double>(n, inf));
    for (int i = 0; i < n; ++i) d[i][i] = 0;
    for (auto& edge : campus["edges"]) {
        int a = edge[0], b = edge[1];
        d[a][b] = d[b][a] = std::hypot(nodes[a][0].get<double>() - nodes[b][0].get<double>(),
                                       nodes[a][1].get<double>() - nodes[b][1].get<double>());
    }
    for (int k = 0; k < n; ++k)
        for (int i = 0; i < n; ++i) {
            if (!std::isfinite(d[i][k])) continue;
            for (int j = 0; j < n; ++j) d[i][j] = std::min(d[i][j], d[i][k] + d[k][j]);
        }
    for (int i = 0; i < int(sites.size()); ++i) {
        for (int j = 0; j < int(sites.size()); ++j) {
            int a = sites[i]["node"], b = sites[j]["node"];
            auto route = e.run({{"op","route"}, {"from",i}, {"to",j}});
            CHECK(closeEnough(route["distance"], d[a][b]));
            CHECK(route["route"].front() == nodes[a] && route["route"].back() == nodes[b]);
        }
    }
    std::cout << sites.size() * sites.size() << " route pairs match Floyd-Warshall.\n";
}

// 在给定地图上长期连续接单，检查状态互斥、路线长度和订单守恒。
static void testSimulation(const Json& campus) {
    Engine e;
    auto state = e.run({{"op","init"}, {"campus",campus}, {"seed",2026}});
    CHECK(!state.contains("error"));
    for (int frame = 0; frame < 600; ++frame) {
        auto& offers = state["offers"];
        CHECK(offers.size() >= 5 && offers.size() <= 20);
        std::set<int> ids;
        int completed = 0;
        for (auto& order : offers) {
            CHECK(order["expires"] > state["now"]);
            CHECK(order["distance"] > 0);
            CHECK(ids.insert(order["id"].get<int>()).second);
        }
        for (auto& rider : state["riders"]) {
            completed += rider["count"].get<int>();
            CHECK(rider["orders"].size() <= 3);
            for (auto& order : rider["orders"]) CHECK(ids.insert(order["id"].get<int>()).second);
            auto& route = rider["route"];
            double length = 0;
            for (size_t i = 1; i < route.size(); ++i)
                length += std::hypot(route[i][0].get<double>() - route[i-1][0].get<double>(),
                                     route[i][1].get<double>() - route[i-1][1].get<double>());
            CHECK(closeEnough(length, rider["distance"]));
        }
        CHECK(int(ids.size()) + completed + state["expired"].get<int>() == state["generated"]);
        if (state["riders"][0]["orders"].size() < 3) {
            auto accepted = e.run({{"op","accept"}, {"id",offers[0]["id"]}, {"silent",true}});
            CHECK(!accepted.contains("error"));
        }
        state = e.run({{"op","tick"}, {"dt",42.5}});
    }
    CHECK(state["history"].size() <= 50 && state["riders"][0]["count"] > 0);
    std::cout << campus["nodes"].size() << " nodes, " << campus["pois"].size()
              << " sites, " << state["generated"] << " orders, "
              << state["riders"][0]["count"] << " player deliveries\n";
}

int main(int argc, char** argv) {
    testExample();
    compareWithFloyd(sample());
    testSimulation(sample());
    if (argc > 1) {
        std::ifstream input(argv[1]);
        CHECK(input.good());
        Json campus = Json::parse(input);
        compareWithFloyd(campus);
        testSimulation(campus);
    }
    std::cout << "All engine tests passed.\n";
}

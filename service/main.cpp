#include <sys/socket.h>
#include <netinet/in.h>
#include <unistd.h>
#include <cstring>
#include <string>
#include <iostream>
#include <sstream>
#include <vector>
#include <algorithm>

#include "repository_manager.hpp"

const int PORT = 8080;

// 简单的 URL 解析器
struct UrlParams {
    std::string path;
    std::map<std::string, std::string> query;
};

UrlParams parse_url(const std::string& url) {
    UrlParams res;
    size_t q_pos = url.find('?');
    if (q_pos == std::string::npos) {
        res.path = url;
    } else {
        res.path = url.substr(0, q_pos);
        std::string query_str = url.substr(q_pos + 1);
        std::stringstream ss(query_str);
        std::string segment;
        while (std::getline(ss, segment, '&')) {
            size_t eq_pos = segment.find('=');
            if (eq_pos != std::string::npos) {
                res.query[segment.substr(0, eq_pos)] = segment.substr(eq_pos + 1);
            }
        }
    }
    return res;
}

void handle_client(int client_fd) {
    char buffer[4096];
    ssize_t bytes_read = read(client_fd, buffer, sizeof(buffer) - 1);
    if (bytes_read <= 0) {
        close(client_fd);
        return;
    }
    buffer[bytes_read] = '\0';

    std::string request(buffer);
    std::istringstream iss(request);
    std::string method, url, protocol;
    iss >> method >> url >> protocol;

    // 处理 CORS 预检请求
    if (method == "OPTIONS") {
        std::stringstream ss;
        ss << "HTTP/1.1 204 No Content\r\n";
        ss << "Access-Control-Allow-Origin: *\r\n";
        ss << "Access-Control-Allow-Methods: GET, OPTIONS\r\n";
        ss << "Access-Control-Allow-Headers: Content-Type\r\n";
        ss << "Access-Control-Max-Age: 86400\r\n";
        ss << "Connection: close\r\n\r\n";
        write(client_fd, ss.str().c_str(), ss.str().size());
        close(client_fd);
        return;
    }

    if (method != "GET") {
        std::string response = "HTTP/1.1 405 Method Not Allowed\r\n"
                               "Access-Control-Allow-Origin: *\r\n"
                               "Connection: close\r\n\r\n";
        write(client_fd, response.c_str(), response.size());
        close(client_fd);
        return;
    }

    // 解析 URL
    // 预期格式: /v1/repository/height_tol0/blob?i=...&j=...&k=...&layer=data
    UrlParams params = parse_url(url);
    // 路由匹配
    // 基本格式: /api/v1/dataset/<dataset_id>/<resource_type>/...
    std::string api_prefix = "/api/v1/dataset/";
    
    if (params.path.find(api_prefix) == 0) {
        
        // 提取余下路径段
        size_t start = api_prefix.size();
        std::string rest = params.path.substr(start);
        size_t next_slash = rest.find('/');
        
        if (next_slash == std::string::npos) {
            std::string resp = "HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
            write(client_fd, resp.c_str(), resp.size());
            close(client_fd);
            return;
        }

        std::string dataset_id = rest.substr(0, next_slash);
        std::string resource_path = rest.substr(next_slash + 1);
        
        // 1. 获取地形元数据
        if (resource_path == "terrain-meta") {
            auto meta_data = RepositoryManager::instance().get_meta(dataset_id, "terrain");
            if (!meta_data.empty()) {
                std::stringstream header;
                header << "HTTP/1.1 200 OK\r\n"
                    << "Content-Type: application/xml\r\n"
                    << "Content-Length: " << meta_data.size() << "\r\n"
                    << "Access-Control-Allow-Origin: *\r\n"
                    << "Connection: close\r\n\r\n";
                write(client_fd, header.str().c_str(), header.str().size());
                write(client_fd, meta_data.c_str(), meta_data.size());
            } else {
                std::string resp = "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
                write(client_fd, resp.c_str(), resp.size());
            }
        }
        // 2. 获取纹理元数据
        else if (resource_path == "texture-meta") {
            auto meta_data = RepositoryManager::instance().get_meta(dataset_id, "texture");
            if (!meta_data.empty()) {
                std::stringstream header;
                header << "HTTP/1.1 200 OK\r\n"
                    << "Content-Type: application/xml\r\n"
                    << "Content-Length: " << meta_data.size() << "\r\n"
                    << "Access-Control-Allow-Origin: *\r\n"
                    << "Connection: close\r\n\r\n";
                write(client_fd, header.str().c_str(), header.str().size());
                write(client_fd, meta_data.c_str(), meta_data.size());
            } else {
                std::string resp = "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
                write(client_fd, resp.c_str(), resp.size());
            }
        }
        // 3. 地形或纹理瓦片数据访问 (例如 terrain/blob?i=... 或 texture/0/0/0.jpg)
        // 简化暂且沿用 params.query 来拿 i j k
        else if (resource_path.find("terrain/blob") == 0) {
            try {
                int i = std::stoi(params.query["i"]);
                int j = std::stoi(params.query["j"]);
                int k = std::stoi(params.query["k"]);
                std::string layer = params.query.count("layer") ? params.query["layer"] : "data";
                
                std::cout << "[Server] Request Terrain: " << dataset_id << " (" << i << "," << j << "," << k << ") layer=" << layer << std::endl;
                
                // 地形BDB通常名为 terrain.data
                auto data = RepositoryManager::instance().get_blob(dataset_id, "terrain", layer, i, j, k);
                
                if (!data.empty()) {
                    std::stringstream header;
                    header << "HTTP/1.1 200 OK\r\n"
                        << "Content-Type: application/octet-stream\r\n"
                        << "Content-Length: " << data.size() << "\r\n"
                        << "Access-Control-Allow-Origin: *\r\n"
                        << "Connection: close\r\n\r\n";
                    write(client_fd, header.str().c_str(), header.str().size());
                    write(client_fd, data.data(), data.size());
                } else {
                    std::stringstream header;
                    header << "HTTP/1.1 200 OK\r\n"
                        << "Content-Type: application/octet-stream\r\n"
                        << "Content-Length: 0\r\n"
                        << "Access-Control-Allow-Origin: *\r\n"
                        << "Connection: close\r\n\r\n";
                    write(client_fd, header.str().c_str(), header.str().size());
                }
            } catch (...) {
                std::string resp = "HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
                write(client_fd, resp.c_str(), resp.size());
            }
        }
        else if (resource_path.find("texture/blob") == 0) {
            try {
                int z = std::stoi(params.query["z"]);
                int x = std::stoi(params.query["x"]);
                int y = std::stoi(params.query["y"]);
                
                char path_buf[256];
                // 路径格式对齐 ratman quadtree: {z}/{y_hi}/{y_lo}/{x_hi}/{x_lo}.jpg
                snprintf(path_buf, sizeof(path_buf), "%02d/%04x/%04x/%04x/%04x.jpg", z, y >> 16, y & 0xFFFF, x >> 16, x & 0xFFFF);
                
                // Construct the static file path: /wksp/data/ps/ps-quadtree/...
                std::string full_path = "/wksp/data/" + dataset_id + "/" + dataset_id + "-quadtree/" + path_buf;
                std::cout << "[Server] Request Texture: " << dataset_id << " (z=" << z << ", x=" << x << ", y=" << y << ") -> " << full_path << std::endl;
                
                FILE* fp = fopen(full_path.c_str(), "rb");
                if (fp) {
                    fseek(fp, 0, SEEK_END);
                    long size = ftell(fp);
                    fseek(fp, 0, SEEK_SET);
                    
                    std::vector<uint8_t> data(size);
                    fread(data.data(), 1, size, fp);
                    fclose(fp);

                    std::stringstream header;
                    header << "HTTP/1.1 200 OK\r\n"
                        << "Content-Type: image/jpeg\r\n"
                        << "Content-Length: " << data.size() << "\r\n"
                        << "Access-Control-Allow-Origin: *\r\n"
                        << "Connection: close\r\n\r\n";
                    write(client_fd, header.str().c_str(), header.str().size());
                    write(client_fd, data.data(), data.size());
                } else {
                    std::string resp = "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
                    write(client_fd, resp.c_str(), resp.size());
                }
            } catch (...) {
                std::string resp = "HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
                write(client_fd, resp.c_str(), resp.size());
            }
        }
        else {
            std::string resp = "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
            write(client_fd, resp.c_str(), resp.size());
        }
    } else if (url == "/health") {
        std::string resp = "HTTP/1.1 200 OK\r\n"
                           "Content-Type: application/json\r\n"
                           "Access-Control-Allow-Origin: *\r\n"
                           "Content-Length: 18\r\n\r\n"
                           "{\"status\":\"ready\"}";
        write(client_fd, resp.c_str(), resp.size());
    } else {
        std::string resp = "HTTP/1.1 404 Not Found\r\n"
                           "Access-Control-Allow-Origin: *\r\n"
                           "Content-Length: 0\r\n\r\n";
        write(client_fd, resp.c_str(), resp.size());
    }

    close(client_fd);
}

int main() {
    int server_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (server_fd == 0) {
        perror("Socket failed");
        return 1;
    }

    int opt = 1;
    setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR | SO_REUSEPORT, &opt, sizeof(opt));

    struct sockaddr_in address;
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = INADDR_ANY;
    address.sin_port = htons(PORT);

    if (bind(server_fd, (struct sockaddr *)&address, sizeof(address)) < 0) {
        perror("Bind failed");
        return 1;
    }

    if (listen(server_fd, 10) < 0) {
        perror("Listen failed");
        return 1;
    }

    std::cout << "vicrepo-lite running on port " << PORT << std::endl;

    while (true) {
        struct sockaddr_in client_addr;
        socklen_t client_len = sizeof(client_addr);
        int client_fd = accept(server_fd, (struct sockaddr *)&client_addr, &client_len);
        if (client_fd >= 0) {
            handle_client(client_fd);
        }
    }

    return 0;
}

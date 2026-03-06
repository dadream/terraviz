#ifndef REPOSITORY_MANAGER_HPP
#define REPOSITORY_MANAGER_HPP

#include <vic/vfs/repository.hpp>
#include <string>
#include <map>
#include <mutex>
#include <iostream>

class RepositoryManager {
public:
    static RepositoryManager& instance() {
        static RepositoryManager inst;
        return inst;
    }

    // 获取源文件 XML 内容
    std::string get_meta(const std::string& dataset, const std::string& type) {
        std::string data_root = "/wksp/data/" + dataset + "/";
        std::string req_file;
        if (type == "terrain") {
            req_file = data_root + "terrain.xml"; 
        } else if (type == "texture") {
            req_file = data_root + "victms.xml"; 
        }

        std::cout << "[RepoMgr] Read Meta: " << req_file << std::endl;
        FILE* fp = fopen(req_file.c_str(), "rb");
        if (!fp) return "";

        fseek(fp, 0, SEEK_END);
        long size = ftell(fp);
        fseek(fp, 0, SEEK_SET);

        std::string content(size, '\0');
        fread(&content[0], 1, size, fp);
        fclose(fp);
        return content;
    }

    // 获取数据 Blob
    // resource_name: "terrain" (对应 terrain.bdb) 或 "texture" (对应 texture.bdb)
    std::vector<uint8_t> get_blob(const std::string& dataset,
                                  const std::string& resource_name, 
                                  const std::string& layer, // "data" or "root"
                                  int i, int j, int k) {
        std::lock_guard<std::mutex> lock(mutex_);
        
        std::string key_str = dataset + "_" + resource_name + "_" + layer;
        vic::vfs::repository* repo = get_or_open_repo(dataset, resource_name, layer, key_str);
        
        if (!repo || !repo->is_open()) {
            return {};
        }

        vic::vfs::repository::key_t key(i, j, k);
        uint32_t size = 0;
        const uint8_t* data_ptr = repo->get_data(key, size);
        
        if (data_ptr && size > 0) {
            return std::vector<uint8_t>(data_ptr, data_ptr + size);
        }
        return {};
    }

private:
    RepositoryManager() {}
    ~RepositoryManager() {
        for (auto& kv : repos_) {
            delete kv.second;
        }
    }

    std::map<std::string, vic::vfs::repository*> repos_;
    std::mutex mutex_;

    vic::vfs::repository* get_or_open_repo(const std::string& dataset, const std::string& resource_name, const std::string& layer, const std::string& cache_key) {
        if (repos_.find(cache_key) != repos_.end()) {
            return repos_[cache_key];
        }

        // 文件路径: /wksp/data/{dataset}/{resource_name}.{layer}
        // 例如: /wksp/data/ps/terrain.data
        std::string data_root = "/wksp/data/" + dataset + "/";
        std::string full_path = data_root + resource_name + "." + layer; 
        
        std::cout << "[RepoMgr] Opening: " << full_path << std::endl;
        
        vic::vfs::repository* repo = new vic::vfs::repository();
        repo->open_read(full_path);
        
        if (repo->is_open()) {
            repos_[cache_key] = repo;
            return repo;
        } else {
            delete repo;
            std::cerr << "[RepoMgr] Failed to open: " << full_path << std::endl;
            return nullptr;
        }
    }
};

#endif

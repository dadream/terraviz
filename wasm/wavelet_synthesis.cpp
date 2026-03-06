// ... (Same includes and math functions as before) ...
#include <emscripten/bind.h>
#include <vector>
#include <algorithm>
#include <cmath>
#include <iostream>

using namespace emscripten;

template <typename T>
class SimpleArray2D {
public:
    std::vector<T> data;
    int width;
    int height;

    SimpleArray2D() : width(0), height(0) {}
    SimpleArray2D(int h, int w) : width(w), height(h) {
        data.resize(w * h, 0);
    }

    void resize(int h, int w) {
        width = w;
        height = h;
        data.resize(w * h);
    }

    // Column-Major indexing to match sl::dense_array
    inline T& operator()(int y, int x) {
        return data[x * height + y];
    }

    inline const T& operator()(int y, int x) const {
        return data[x * height + y];
    }
    
    inline int count() const { return data.size(); }
};

typedef int32_t value_t;
typedef SimpleArray2D<value_t> array2_t;

// ... (Math functions remain unchanged)
static inline int32_t average(int32_t x00, int32_t x01, int32_t x10, int32_t x11) {
    int32_t x = (x00 + x01 + x10 + x11);
    return (x > 0) ? ((x + 2) / 4) : ((x - 2) / 4);
}

static inline int32_t half_average(int32_t x00, int32_t x01, int32_t x10, int32_t x11) {
    int32_t x = (x00 + x01 + x10 + x11);
    return (x > 0) ? ((x + 4) / 8) : ((x - 4) / 8);
}

static inline int32_t neville4(int32_t v00, int32_t v01, int32_t v02, int32_t v03, 
                               int32_t v10, int32_t v11, int32_t v12, int32_t v13, 
                               int32_t v20, int32_t v21, int32_t v22, int32_t v23, 
                               int32_t v30, int32_t v31, int32_t v32, int32_t v33) {
    int32_t x = 10 * (v11 + v12 + v21 + v22) - (v01 + v02 + v10 + v20 + v13 + v23 + v31 + v32);
    return (x > 0) ? (x + 16) / 32 : (x - 16) / 32;
}

static value_t quincunx_predict(const array2_t& P, int i, int j) {
    if (i>0 && i+2<P.height && j>0 && j+2<P.width) {
        return neville4(P(i-1,j-1), P(i-1,j+0), P(i-1,j+1), P(i-1,j+2), 
                        P(i+0,j-1), P(i+0,j+0), P(i+0,j+1), P(i+0,j+2), 
                        P(i+1,j-1), P(i+1,j+0), P(i+1,j+1), P(i+1,j+2), 
                        P(i+2,j-1), P(i+2,j+0), P(i+2,j+1), P(i+2,j+2));      
    } else {
        return average(P(i+0,j+0), P(i+0,j+1), 
                       P(i+1,j+0), P(i+1,j+1));
    }
}

static value_t quincunx_half_update(const array2_t& H, int i, int j) {
    return half_average(H(i-1,j-1), H(i-1,j-0), 
                        H(i-0,j-1), H(i-0,j-0));
}

static void synthesis_in(array2_t& P, array2_t& Q, const array2_t& L, const array2_t& H) {
    int h = P.height;
    int w = P.width;
    
    for (int i=0; i<h; ++i) {
        for (int j=0; j<w; ++j) {
            if ((i==0 || j==0 || i==h-1 || j==w-1)) {
                P(i,j) = L(i,j);
            } else {
                P(i,j) = L(i,j) - quincunx_half_update(H,i,j);
            }
        }
    }

    for (int i=0; i<h-1; ++i) {
        for (int j=0; j<w-1; ++j) {
            Q(i,j) = H(i,j) + quincunx_predict(P, i, j);
        }
    }
}

static int matrix_index(int y, int x, int child_i, int child_j, int patch_dim, int matrix_width) {
    if (child_i == 0) {
        if (child_j == 0) {
            return ( x - y + patch_dim) * matrix_width + (-x - y + patch_dim);
        } else {
            return (-x - y + patch_dim) * matrix_width + (-x + y + patch_dim);
        }
    } else {
        if (child_j == 0) {
            return (-x + y + patch_dim) * matrix_width + ( x + y + patch_dim);
        } else {
            return ( x + y + patch_dim) * matrix_width + ( x - y + patch_dim);
        }
    }
}

// Emscripten val helper
std::vector<int32_t> convertJSArrayToNumberVector(val v) {
    if (v.isNull() || v.isUndefined()) return {};
    auto l = v["length"].as<unsigned>();
    std::vector<int32_t> rv;
    rv.resize(l);
    for(unsigned i = 0; i < l; ++i) {
        rv[i] = v[i].as<int32_t>();
    }
    return rv;
}

val synthesize_children_v2(val d0_val, val d1_val, val residual_data_val, int patch_dim) {
    std::vector<int32_t> d0_vec = convertJSArrayToNumberVector(d0_val);
    std::vector<int32_t> d1_vec = convertJSArrayToNumberVector(d1_val);
    std::vector<int32_t> residual_vec = convertJSArrayToNumberVector(residual_data_val);
    
    int N = patch_dim;
    int tri_size = (N + 1) * (N + 2) / 2;
    int stride = N + 1;

    if (d0_vec.size() != tri_size) return val::null();
    
    array2_t filtered_l(N+1, N+1);
    
    // Fill d0
    int count = 0;
    for(int y = 0; y < N+1; ++y) {
        for(int x = 0; x < N+1 - y; ++x) {
            filtered_l(y, x) = d0_vec[count++];
        }
    }
    
    // Fill d1 or mirror
    if (d1_vec.size() == tri_size) {
        count = tri_size - 1;
        for(int y = 0; y < N+1; ++y) {
            for(int x = N - y; x < N+1; ++x) {
                filtered_l(y, x) = d1_vec[count--];
            }
        }
    } else {
        // Mirror d0 along secondary diagonal (x + y = N)
        for (int y = 0; y <= N; ++y) {
            for(int x = 0; x <= N - y; ++x) {
                filtered_l(N - x, N - y) = filtered_l(y, x);
            }
        }
    }
    
    bool is_compact = (residual_vec.size() == N * N);
    bool is_full = (residual_vec.size() == stride * stride);
    if (!is_compact && !is_full) return val::null();

    int matrix_width = 2 * N + 1;
    std::vector<value_t> matrix_values(matrix_width * matrix_width, 0);
    
    int res_size = is_full ? N+1 : N;
    array2_t offset(res_size, res_size);
    offset.data = residual_vec; // Column-Major direct assignment
    
    array2_t p(N+1, N+1);
    array2_t q(N, N);
    synthesis_in(p, q, filtered_l, offset);
    
    // Reassemble P into Row-Major matrix_values
    for(int y = 1; y < N; ++y) {
        int y_offset = 2 * y * matrix_width;
        for(int x = 1; x < N; ++x) matrix_values[y_offset+2*x] = p(y, x);
    }
    // Reassemble Q into Row-Major matrix_values
    for (int y = 1; y < N+1; ++y) {
        int y_offset = (2 * y - 1) * matrix_width;
        for(int x = 1; x < N+1; ++x) matrix_values[y_offset+2*x-1] = q(y-1, x-1);
    }
    
    // Reassemble Boundaries
    uint32_t offset_bottom = 2 * N * matrix_width + 2 * N;
    // d0 boundaries
    int cnt0 = 0;
    for (int i = 0; i <= N; ++i) {
        matrix_values[2 * i * matrix_width] = d0_vec[cnt0]; // Left column
        matrix_values[2 * i] = d0_vec[i]; // Top row
        cnt0 += (N + 1 - i);
    }
    // d1 boundaries (or mirrored d0)
    if (d1_vec.size() == tri_size) {
        int cnt1 = 0;
        for (int i = 0; i <= N; ++i) {
            matrix_values[2 * (N - i) * matrix_width + 2 * N] = d1_vec[cnt1]; // Right column
            matrix_values[offset_bottom - 2 * i] = d1_vec[i]; // Bottom row
            cnt1 += (N + 1 - i);
        }
    } else {
        int cnt0_back = 0;
        for (int i = 0; i <= N; ++i) {
            matrix_values[2 * (N - i) * matrix_width + 2 * N] = d0_vec[i]; // Right column
            matrix_values[offset_bottom - 2 * i] = d0_vec[cnt0_back]; // Bottom row
            cnt0_back += (N + 1 - i);
        }
    }
    
    val result = val::array();
    for(int i=0; i<2; ++i) {
        for(int j=0; j<2; ++j) {
            std::vector<int32_t> child_data(tri_size);
            int count = 0;
            for(int y = 0; y <= N; ++y) {
                for(int x = 0; x <= N - y; ++x) {
                    int idx = matrix_index(y, x, i, j, N, matrix_width);
                    child_data[count++] = matrix_values[idx];
                }
            }
            result.call<void>("push", val::array(child_data));
        }
    }
    
    return result;
}

// Keep old signature for compatibility but it will only work with square parent_data if size is stride*stride
val synthesize_children(val parent_data_val, val residual_data_val, int patch_dim) {
    std::vector<int32_t> parent_vec = convertJSArrayToNumberVector(parent_data_val);
    int N = patch_dim;
    int tri_size = (N + 1) * (N + 2) / 2;
    if (parent_vec.size() == tri_size) {
        return synthesize_children_v2(parent_data_val, val::null(), residual_data_val, patch_dim);
    }
    // Fallback or error ... actually let's just use v2 logic for square too if needed.
    return val::null();
}

EMSCRIPTEN_BINDINGS(wavelet_synthesis) {
    function("synthesize_children", &synthesize_children);
    function("synthesize_children_v2", &synthesize_children_v2);
}
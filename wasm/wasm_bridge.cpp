#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <vector>
#include <algorithm>
#include <cstring>
#include <cmath>
#include <sl/hidwt_array_codec.hpp>
#include <sl/quantized_array_codec.hpp>
#include <sl/dense_array.hpp>

using namespace emscripten;

#define SL_IDX(i, j, h) ((i) + (j) * (h))
#define ROW_MAJOR_IDX(x, y, w) ((x) + (y) * (w))

template<typename T>
val to_js_array(const std::vector<T>& vec) {
    val arr = val::array();
    for (const auto& v : vec) arr.call<void>("push", v);
    return arr;
}

val decode_height_tile(int ptr_val, int totalSize) {
    uint8_t* ptr = reinterpret_cast<uint8_t*>(ptr_val);
    if (totalSize < 4) return val::null();
    
    // Read the Little Endian patch_size
    uint32_t patch_size = ptr[0] | (ptr[1] << 8) | (ptr[2] << 16) | (ptr[3] << 24);
    
    printf("[WASM DEBUG] ptr_val: %d, totalSize: %d, patch_size: %u\n", ptr_val, totalSize, patch_size);
    
    if (patch_size > totalSize - 4) {
        printf("[WASM DEBUG] Rejected: patch_size > totalSize - 4\n");
        return val::null(); // Prevents hardware trap
    }
    
    // Antigravity Memory: Use an isolated stack buffer to stabilize unaligned/buggy memory reads by the legacy codec
    std::vector<uint8_t> decode_buffer(totalSize + 1024, 0); // Include 1024-byte padding explicitly requested
    std::memcpy(decode_buffer.data(), ptr, totalSize);
    
    sl::quantized_array_codec codec;
    codec.set_is_compressing_header(true); // Legacy engine always sets this to true
    sl::dense_array<int32_t, 2, void> heights;
    
    try {
        // According to our memories, we must use patch_size + padding, otherwise the range coder might read past memory
        int limit = patch_size + 1024;
        if (limit > totalSize - 4 + 1024) limit = totalSize - 4 + 1024; // Use true padded bounds
        printf("[WASM DEBUG] Calling quantized_array_codec with limit: %d on isolated buffer\n", limit);
        codec.int32_decompress(heights, decode_buffer.data() + 4, limit);
    } catch (...) {
        printf("[WASM DEBUG] Decompression threw an exception!\n");
        return val::null();
    }
    
    int w = heights.extent()[0];
    int h = heights.extent()[1];
    
    printf("[WASM DEBUG] Decoded Matrix: %d x %d\n", w, h);
    
    // Heuristic guard for root nodes
    if (w <= 0 || h <= 0 || w > 128 || h > 128) {
        printf("[WASM DEBUG] Rejected: w/h out of bounds: %d x %d\n", w, h);
        return val::null();
    }
    
    int len = w * h;
    std::vector<int32_t> result(len);
    // Transpose: dense_array is Column-Major (row + col*h), frontend expects Row-Major (row*w + col)
    for(int row=0; row<h; row++) {
        for(int col=0; col<w; col++) {
            result[row * w + col] = heights[row + col * h];
        }
    }
    
    return to_js_array(result);
}

val distribute_child_data(val matrix_val, int child_i, int child_j) {
    int stride = 129; 
    int N = 64; 
    int size = (N + 1) * (N + 2) / 2;
    std::vector<int32_t> child_values(size);

    std::vector<int32_t> matrix_vec(stride * stride);
    for(int k=0; k<stride*stride; k++) {
        matrix_vec[k] = matrix_val[k].as<int32_t>();
    }

    int count = 0;
    for(int y = 0; y <= N; ++y) {
        for(int x = 0; x <= N - y; ++x) {
            int r, c;
            if (child_i == 0) {
                if (child_j == 0) {
                    r =  x - y + N;
                    c = -x - y + N;
                } else {
                    r = -x - y + N;
                    c = -x + y + N;
                }
            } else {
                if (child_j == 0) {
                    r = -x + y + N;
                    c =  x + y + N;
                } else {
                    r =  x + y + N;
                    c =  x - y + N;
                }
            }
            int idx = r * stride + c;
            child_values[count++] = matrix_vec[idx];
        }
    }
    return to_js_array(child_values);
}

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

val synthesize_full_matrix(val d0_val, val d1_val, val r_val, int N) {
    int stride = N + 1;
    int MW = 2 * N + 1;

    std::vector<int32_t> L(stride * stride, 0);
    
    if (!d0_val.isNull() && !d0_val.isUndefined()) {
        int d0_len = d0_val["length"].as<int>();
        std::vector<int32_t> d0_vec(d0_len);
        for(int k=0; k<d0_len; k++) d0_vec[k] = d0_val[k].as<int32_t>();
        int cnt = 0;
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(x, y, stride)] = d0_vec[cnt++];
    }
    
    if (!d1_val.isNull() && !d1_val.isUndefined()) {
        int d1_len = d1_val["length"].as<int>();
        std::vector<int32_t> d1_vec(d1_len);
        for(int k=0; k<d1_len; k++) d1_vec[k] = d1_val[k].as<int32_t>();
        int cnt = d1_len - 1;
        for(int y=0; y<=N; y++) {
            for(int x = N-y; x<=N; x++) {
                L[ROW_MAJOR_IDX(x, y, stride)] = d1_vec[cnt--];
            }
        }
    }
    
    if (d1_val.isNull() || d1_val.isUndefined()) {
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)] = L[ROW_MAJOR_IDX(x, y, stride)];
    } else if (d0_val.isNull() || d0_val.isUndefined()) {
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(x, y, stride)] = L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)];
    }

    int r_len = r_val["length"].as<int>();
    std::vector<int32_t> R(r_len);
    for(int k=0; k<r_len; k++) R[k] = r_val[k].as<int32_t>();

    std::vector<int32_t> mat(MW * MW, 0);
    // Inverse Update
    for(int j=0; j<stride; j++) {
        for(int i=0; i<stride; i++) {
            if (i==0 || j==0 || i==N || j==N) {
                mat[ROW_MAJOR_IDX(2*j, 2*i, MW)] = L[ROW_MAJOR_IDX(j, i, stride)];
            } else {
                // R is also received row-major from JSON [CORE_R]
                int32_t h00 = R[ROW_MAJOR_IDX(j-1, i-1, N)], h10 = R[ROW_MAJOR_IDX(j, i-1, N)], 
                        h01 = R[ROW_MAJOR_IDX(j-1, i, N)], h11 = R[ROW_MAJOR_IDX(j, i, N)];
                mat[ROW_MAJOR_IDX(2*j, 2*i, MW)] = L[ROW_MAJOR_IDX(j, i, stride)] - half_average(h00, h10, h01, h11);
            }
        }
    }
    // Inverse Predict
    for(int j=0; j<N; j++) {
        for(int i=0; i<N; i++) {
            int32_t pred;
            if (i>0 && i+2 < stride && j>0 && j+2 < stride) {
                pred = neville4(mat[ROW_MAJOR_IDX(2*j-2, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i-2, MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i,   MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i+2, MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i+4, MW)]);
            } else {
                pred = average(mat[ROW_MAJOR_IDX(2*j, 2*i, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+2, MW)]);
            }
            mat[ROW_MAJOR_IDX(2*j+1, 2*i+1, MW)] = R[ROW_MAJOR_IDX(j, i, N)] + pred;
        }
    }
    return to_js_array(mat);
}

val verify_splicing(val d0_val, val d1_val, int N) {
    int stride = N + 1;
    std::vector<int32_t> L(stride * stride, 0);
    
    if (!d0_val.isNull() && !d0_val.isUndefined()) {
        int len = d0_val["length"].as<int>();
        std::vector<int32_t> d0_vec(len);
        for(int k=0; k<len; k++) d0_vec[k] = d0_val[k].as<int32_t>();
        int cnt = 0;
        for(int y=0; y<=N; y++) {
            for(int x=0; x<=N-y; x++) {
                L[ROW_MAJOR_IDX(x, y, stride)] = d0_vec[cnt++];
            }
        }
    }
    
    if (!d1_val.isNull() && !d1_val.isUndefined()) {
        int len = d1_val["length"].as<int>();
        std::vector<int32_t> d1_vec(len);
        for(int k=0; k<len; k++) d1_vec[k] = d1_val[k].as<int32_t>();
        int cnt = len - 1;
        for(int y=0; y<=N; y++) {
            for(int x = N-y; x<=N; x++) {
                L[ROW_MAJOR_IDX(x, y, stride)] = d1_vec[cnt--];
            }
        }
    }
    
    if (d1_val.isNull() || d1_val.isUndefined()) {
        // Mirror for roots (d1 is null)
        for(int y=0; y<=N; y++) {
            for(int x=0; x<=N-y; x++) {
                L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)] = L[ROW_MAJOR_IDX(x, y, stride)];
            }
        }
    } else if (d0_val.isNull() || d0_val.isUndefined()) {
        // Mirror for roots (d0 is null)
        for(int y=0; y<=N; y++) {
            for(int x=0; x<=N-y; x++) {
                L[ROW_MAJOR_IDX(x, y, stride)] = L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)];
            }
        }
    }

    return to_js_array(L);
}
// synthesize_children_v3: called by frontend to refine a diamond
// d0_val, d1_val: parent NW/SE triangular patches (JS arrays of int32)
// residual_val: DECODED residual data (Int32Array, already Row-Major, NxN)
//   Note: frontend's onLoadRequest already calls decode(), so this is NOT a raw blob
// N: patchDim (typically 64)
// mode: unused for now
val synthesize_children_v3(val d0_val, val d1_val, val residual_val, int N, int mode) {
    (void)mode;
    
    // residual_val is already a decoded Int32Array (Row-Major, NxN = 4096 values)
    int r_len = residual_val["length"].as<int>();
    int rN = (int)std::sqrt((double)r_len); // should be N (64)
    if (rN * rN != r_len || rN <= 0 || rN > 128) {
        printf("[WASM] synthesize_children_v3: unexpected residual length %d (sqrt=%d)\n", r_len, rN);
        return val::null();
    }
    
    // Copy decoded residual (already Row-Major)
    std::vector<int32_t> R(r_len);
    for(int k=0; k<r_len; k++) R[k] = residual_val[k].as<int32_t>();
    
    // 2. Build parent full matrix L from d0/d1
    int stride = N + 1;
    std::vector<int32_t> L(stride * stride, 0);
    
    if (!d0_val.isNull() && !d0_val.isUndefined()) {
        int d0_len = d0_val["length"].as<int>();
        std::vector<int32_t> d0_vec(d0_len);
        for(int k=0; k<d0_len; k++) d0_vec[k] = d0_val[k].as<int32_t>();
        int cnt = 0;
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(x, y, stride)] = d0_vec[cnt++];
    }
    
    if (!d1_val.isNull() && !d1_val.isUndefined()) {
        int d1_len = d1_val["length"].as<int>();
        std::vector<int32_t> d1_vec(d1_len);
        for(int k=0; k<d1_len; k++) d1_vec[k] = d1_val[k].as<int32_t>();
        int cnt = d1_len - 1;
        for(int y=0; y<=N; y++) {
            for(int x = N-y; x<=N; x++) {
                L[ROW_MAJOR_IDX(x, y, stride)] = d1_vec[cnt--];
            }
        }
    }
    
    // Mirror if one side is missing
    if (d1_val.isNull() || d1_val.isUndefined()) {
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)] = L[ROW_MAJOR_IDX(x, y, stride)];
    } else if (d0_val.isNull() || d0_val.isUndefined()) {
        for(int y=0; y<=N; y++) for(int x=0; x<=N-y; x++) L[ROW_MAJOR_IDX(x, y, stride)] = L[ROW_MAJOR_IDX(stride-1-y, stride-1-x, stride)];
    }
    
    // 3. IDWT Synthesis (same as synthesize_full_matrix)
    int MW = 2 * N + 1;
    std::vector<int32_t> mat(MW * MW, 0);
    
    // Inverse Update
    for(int j=0; j<stride; j++) {
        for(int i=0; i<stride; i++) {
            if (i==0 || j==0 || i==N || j==N) {
                mat[ROW_MAJOR_IDX(2*j, 2*i, MW)] = L[ROW_MAJOR_IDX(j, i, stride)];
            } else {
                int32_t h00 = R[ROW_MAJOR_IDX(j-1, i-1, rN)], h10 = R[ROW_MAJOR_IDX(j, i-1, rN)], 
                        h01 = R[ROW_MAJOR_IDX(j-1, i, rN)], h11 = R[ROW_MAJOR_IDX(j, i, rN)];
                mat[ROW_MAJOR_IDX(2*j, 2*i, MW)] = L[ROW_MAJOR_IDX(j, i, stride)] - half_average(h00, h10, h01, h11);
            }
        }
    }
    // Inverse Predict
    for(int j=0; j<N; j++) {
        for(int i=0; i<N; i++) {
            int32_t pred;
            if (i>0 && i+2 < stride && j>0 && j+2 < stride) {
                pred = neville4(mat[ROW_MAJOR_IDX(2*j-2, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i-2, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i-2, MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i,   MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i,   MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i+2, MW)],
                                mat[ROW_MAJOR_IDX(2*j-2, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+4, MW)], mat[ROW_MAJOR_IDX(2*j+4, 2*i+4, MW)]);
            } else {
                pred = average(mat[ROW_MAJOR_IDX(2*j, 2*i, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i, MW)], mat[ROW_MAJOR_IDX(2*j, 2*i+2, MW)], mat[ROW_MAJOR_IDX(2*j+2, 2*i+2, MW)]);
            }
            mat[ROW_MAJOR_IDX(2*j+1, 2*i+1, MW)] = R[ROW_MAJOR_IDX(j, i, rN)] + pred;
        }
    }
    
    // 4. Extract 4 children from the 129x129 mat
    int childSize = (N + 1) * (N + 2) / 2;
    val result = val::array();
    
    for(int ci = 0; ci < 2; ci++) {
        for(int cj = 0; cj < 2; cj++) {
            std::vector<int32_t> child_values(childSize);
            int count = 0;
            for(int y = 0; y <= N; ++y) {
                for(int x = 0; x <= N - y; ++x) {
                    int r_idx, c_idx;
                    if (ci == 0) {
                        if (cj == 0) {
                            r_idx =  x - y + N;
                            c_idx = -x - y + N;
                        } else {
                            r_idx = -x - y + N;
                            c_idx = -x + y + N;
                        }
                    } else {
                        if (cj == 0) {
                            r_idx = -x + y + N;
                            c_idx =  x + y + N;
                        } else {
                            r_idx =  x + y + N;
                            c_idx =  x - y + N;
                        }
                    }
                    int idx = r_idx * MW + c_idx;
                    child_values[count++] = mat[idx];
                }
            }
            result.call<void>("push", to_js_array(child_values));
        }
    }
    
    return result;
}

// compute_normals_only: compute per-vertex normals from a grid of positions
// positions_val: flat array [x0,y0,z0, x1,y1,z1, ...] in row-major grid order
// width: number of vertices per row (N+1)
val compute_normals_only(val positions_val, int width) {
    int totalFloats = positions_val["length"].as<int>();
    int numVerts = totalFloats / 3;
    int height = numVerts / width;
    
    if (width <= 0 || height <= 0) return val::null();
    
    std::vector<float> pos(totalFloats);
    for(int i=0; i<totalFloats; i++) pos[i] = positions_val[i].as<float>();
    
    std::vector<float> normals(numVerts * 3, 0.0f);
    
    for(int y=0; y<height; y++) {
        for(int x=0; x<width; x++) {
            int idx = y * width + x;
            float nx = 0, ny = 0, nz = 0;
            
            // Central differences
            float px = pos[idx*3+0], py = pos[idx*3+1], pz = pos[idx*3+2];
            
            // dx (right - left)
            float dxX, dxY, dxZ;
            if (x > 0 && x < width-1) {
                int il = (y*width+x-1)*3, ir = (y*width+x+1)*3;
                dxX = pos[ir]-pos[il]; dxY = pos[ir+1]-pos[il+1]; dxZ = pos[ir+2]-pos[il+2];
            } else if (x < width-1) {
                int ir = (y*width+x+1)*3;
                dxX = pos[ir]-px; dxY = pos[ir+1]-py; dxZ = pos[ir+2]-pz;
            } else {
                int il = (y*width+x-1)*3;
                dxX = px-pos[il]; dxY = py-pos[il+1]; dxZ = pz-pos[il+2];
            }
            
            // dy (bottom - top)
            float dyX, dyY, dyZ;
            if (y > 0 && y < height-1) {
                int it = ((y-1)*width+x)*3, ib = ((y+1)*width+x)*3;
                dyX = pos[ib]-pos[it]; dyY = pos[ib+1]-pos[it+1]; dyZ = pos[ib+2]-pos[it+2];
            } else if (y < height-1) {
                int ib = ((y+1)*width+x)*3;
                dyX = pos[ib]-px; dyY = pos[ib+1]-py; dyZ = pos[ib+2]-pz;
            } else {
                int it = ((y-1)*width+x)*3;
                dyX = px-pos[it]; dyY = py-pos[it+1]; dyZ = pz-pos[it+2];
            }
            
            // Cross product: dx × dy
            nx = dxY * dyZ - dxZ * dyY;
            ny = dxZ * dyX - dxX * dyZ;
            nz = dxX * dyY - dxY * dyX;
            
            // Normalize
            float len = std::sqrt(nx*nx + ny*ny + nz*nz);
            if (len > 1e-8f) { nx /= len; ny /= len; nz /= len; }
            else { nx = 0; ny = 0; nz = 1; }
            
            normals[idx*3+0] = nx;
            normals[idx*3+1] = ny;
            normals[idx*3+2] = nz;
        }
    }
    
    val arr = val::array();
    for(int i=0; i<numVerts*3; i++) arr.call<void>("push", normals[i]);
    return arr;
}

EMSCRIPTEN_BINDINGS(terraviz_module) {
    function("synthesize_full_matrix", &synthesize_full_matrix);
    function("verify_splicing", &verify_splicing);
    function("distribute_child_data", &distribute_child_data);
    function("decode_height_tile", &decode_height_tile);
    function("synthesize_children_v3", &synthesize_children_v3);
    function("compute_normals_only", &compute_normals_only);
}

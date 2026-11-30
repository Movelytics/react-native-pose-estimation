cmake_minimum_required(VERSION 3.18)
project(posetrackernet_xnnpack_shim C)
add_library(posetrackernet_xnnpack_shim SHARED xnnpack_shim.c)
target_link_libraries(posetrackernet_xnnpack_shim dl)
# 16 KB memory pages (64-bit Android 15+).
target_link_options(posetrackernet_xnnpack_shim PRIVATE "-Wl,-z,max-page-size=16384")

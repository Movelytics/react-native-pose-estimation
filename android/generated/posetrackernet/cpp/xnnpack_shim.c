// Creates the runtime's XNNPACK delegate with an explicit thread count.
//
// Why this exists: through the Java interpreter API the delegate that the runtime applies by
// itself runs on one thread whatever Interpreter.Options.setNumThreads says (measured on the
// reference phone, LiteRT 1.4.0: same time at 1, 2 and 4 threads). The runtime library exports
// the C functions that create the delegate; they are looked up at run time, so nothing is linked
// against the library at build time.
#include <dlfcn.h>
#include <jni.h>
#include <stdint.h>
#include <string.h>

// The first field of the options is the thread count in every version; the rest is left as the
// runtime's defaults. Larger than the real structure on purpose.
typedef struct { int32_t num_threads; char rest[508]; } Options;

JNIEXPORT jlong JNICALL Java_com_posetracker_posetrackernet_internal_XnnpackShim_create(JNIEnv* env, jclass cls, jint threads) {
  void* lib = dlopen("libtensorflowlite_jni.so", RTLD_NOW);
  if (!lib) return 0;
  Options (*defaults)(void) = (Options (*)(void)) dlsym(lib, "TfLiteXNNPackDelegateOptionsDefault");
  void* (*create)(const Options*) = (void* (*)(const Options*)) dlsym(lib, "TfLiteXNNPackDelegateCreate");
  if (!defaults || !create) return 0;
  Options options;
  memset(&options, 0, sizeof options);
  options = defaults();
  options.num_threads = threads;
  return (jlong) (intptr_t) create(&options);
}

JNIEXPORT void JNICALL Java_com_posetracker_posetrackernet_internal_XnnpackShim_delete(JNIEnv* env, jclass cls, jlong handle) {
  void* lib = dlopen("libtensorflowlite_jni.so", RTLD_NOW);
  if (!lib || !handle) return;
  void (*destroy)(void*) = (void (*)(void*)) dlsym(lib, "TfLiteXNNPackDelegateDelete");
  if (destroy) destroy((void*) (intptr_t) handle);
}

package com.posetracker.posetrackernet.internal

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import org.tensorflow.lite.Interpreter

/**
 * One loaded model on LiteRT's interpreter, on the CPU (XNNPACK). After [run], [outputA] and
 * [outputB] hold the model's two outputs (score map and offset map, told apart by their length).
 *
 * `model`: the decrypted bytes in a direct buffer; it must stay untouched while the engine lives.
 * `inputSide`: 192 or 224. The same weights take both: the input is resized and the output grid
 * follows (24 or 28 cells).
 */
internal class PoseEngine(model: ByteBuffer, val threads: Int, val inputSide: Int) : AutoCloseable {
  private val interpreter: Interpreter
  private val delegate: XnnpackShim
  private val input: ByteBuffer
  private val inputFloats: FloatBuffer
  private val outputBytes: Array<ByteBuffer>
  private val outputFloats: Array<FloatBuffer>
  private val outputMap: Map<Int, Any>
  val outputA: FloatArray
  val outputB: FloatArray

  init {
    // The delegate is created here with its thread count; the one the runtime would apply by itself
    // is switched off (it runs on one thread whatever setNumThreads says).
    delegate = XnnpackShim(threads)
    try {
      interpreter = Interpreter(model.duplicate().order(ByteOrder.nativeOrder()), Interpreter.Options().setNumThreads(threads).setUseXNNPACK(false).addDelegate(delegate))
    } catch (e: Throwable) {
      delegate.close()
      throw e
    }
    val shape = intArrayOf(1, inputSide, inputSide, 3)
    if (!interpreter.getInputTensor(0).shape().contentEquals(shape)) {
      interpreter.resizeInput(0, shape)
      interpreter.allocateTensors()
    }
    input = direct(inputSide * inputSide * 3)
    inputFloats = input.asFloatBuffer()
    check(interpreter.outputTensorCount == 2) { "Expected 2 outputs, got ${interpreter.outputTensorCount}" }
    outputBytes = Array(2) { direct(interpreter.getOutputTensor(it).numElements()) }
    outputFloats = Array(2) { outputBytes[it].asFloatBuffer() }
    outputMap = mapOf(0 to outputBytes[0], 1 to outputBytes[1])
    outputA = FloatArray(outputFloats[0].capacity())
    outputB = FloatArray(outputFloats[1].capacity())
  }

  private fun direct(floats: Int) = ByteBuffer.allocateDirect(floats * 4).order(ByteOrder.nativeOrder())

  /** `tensor`: inputSide x inputSide x 3 floats in -1..1. */
  fun run(tensor: FloatArray) {
    inputFloats.rewind()
    inputFloats.put(tensor)
    input.rewind()
    outputBytes.forEach { it.rewind() }
    interpreter.runForMultipleInputsOutputs(arrayOf<Any>(input), outputMap)
    outputFloats[0].rewind()
    outputFloats[0].get(outputA)
    outputFloats[1].rewind()
    outputFloats[1].get(outputB)
  }

  override fun close() {
    interpreter.close()
    delegate.close()
  }
}

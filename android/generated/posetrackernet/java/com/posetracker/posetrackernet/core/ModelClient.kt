package com.posetracker.posetrackernet.core

import com.posetracker.posetrackernet.PoseTrackerNetException
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.GeneralSecurityException
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/** A model as delivered: its bytes decrypted in memory, and what the API says about it. */
internal class DeliveredModel(
  /** Direct buffer, native order: what the runtime loads. It never leaves the memory of the app. */
  val bytes: ByteBuffer,
  val name: String,
  val version: String,
  val licenseNotice: String,
  val attribution: String,
  val licenseUrl: String,
)

internal object ModelCrypto {
  private val MAGIC = byteArrayOf(0x50, 0x54, 0x4e, 0x31) // "PTN1"

  /**
   * "PTN1" + 12-byte nonce + AES-256-GCM ciphertext and 16-byte tag -> the model's bytes, in a
   * direct buffer. Nothing is written anywhere else. `key` is wiped before returning.
   */
  fun decrypt(sealed: ByteArray, key: ByteArray, aad: String): ByteBuffer {
    try {
      if (sealed.size < 32 || !MAGIC.indices.all { sealed[it] == MAGIC[it] }) throw PoseTrackerNetException.ModelFile("Not a PoseTrackerNet model file")
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, sealed, 4, 12))
      cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
      val plain = ByteBuffer.allocateDirect(sealed.size - 32).order(ByteOrder.nativeOrder())
      cipher.doFinal(ByteBuffer.wrap(sealed, 16, sealed.size - 16), plain)
      plain.flip()
      return plain
    } catch (e: GeneralSecurityException) {
      // A wrong key, a wrong `aad` or a changed file: the tag does not match.
      throw PoseTrackerNetException.ModelFile("The model file could not be decrypted", e)
    } finally {
      key.fill(0)
    }
  }
}

/** Asks the PoseTracker API for a model and returns it decrypted, in memory. No cache, no file. */
internal object ModelClient {
  /**
   * @param model "lite" or "ultra". Only the int8 files are used natively.
   * @param base64 decodes the key (android.util.Base64 on a phone, java.util.Base64 in the tests).
   */
  fun fetch(apiBase: String, apiKey: String, model: String, base64: (String) -> ByteArray): DeliveredModel {
    if (apiKey.isBlank()) throw PoseTrackerNetException.ApiKeyMissing()
    val grant: JSONObject
    val sealed: ByteArray
    try {
      val ask = open(apiBase.trimEnd('/') + "/api/sdk/pose-model")
      val status: Int
      val text: String
      try {
        ask.requestMethod = "POST"
        ask.doOutput = true
        ask.setRequestProperty("Content-Type", "application/json")
        val body = JSONObject().put("apiToken", apiKey.trim()).put("model", model).put("precision", "int8")
        ask.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        status = ask.responseCode
        text = (if (status in 200..299) ask.inputStream else ask.errorStream)?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
      } finally {
        ask.disconnect()
      }
      val answer = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
      if (status == 401 || status == 403) throw PoseTrackerNetException.ApiKeyRefused(answer.optString("message", "HTTP $status"))
      if (status !in 200..299) throw PoseTrackerNetException.Server(status, answer.optString("message", "no message"))
      grant = answer
      val file = open(grant.getString("url")) // short-lived signed address of the encrypted file
      try {
        if (file.responseCode != 200) throw PoseTrackerNetException.Server(file.responseCode, "the model file was not served")
        sealed = file.inputStream.use { it.readBytes() }
      } finally {
        file.disconnect()
      }
    } catch (e: IOException) {
      throw PoseTrackerNetException.Network(e)
    } catch (e: org.json.JSONException) {
      throw PoseTrackerNetException.Server(200, "unexpected answer")
    }
    val expected = grant.optString("sha256")
    if (expected.isNotEmpty() && expected != sha256(sealed)) throw PoseTrackerNetException.ModelFile("The model file received is damaged")
    val key = try { base64(grant.getString("key")) } catch (e: Exception) { throw PoseTrackerNetException.Server(200, "unexpected answer") }
    val bytes = ModelCrypto.decrypt(sealed, key, grant.optString("aad"))
    val license = grant.optJSONObject("license") ?: JSONObject()
    return DeliveredModel(
      bytes, grant.optString("name", "PoseTrackerNet"), grant.optString("version"),
      license.optString("notice", Model.LICENSE_NOTICE), license.optString("attribution", Model.ATTRIBUTION), license.optString("url"),
    )
  }

  private fun open(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
    connectTimeout = 10_000
    readTimeout = 20_000
    useCaches = false // nothing of the exchange is kept on the phone
  }

  private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}

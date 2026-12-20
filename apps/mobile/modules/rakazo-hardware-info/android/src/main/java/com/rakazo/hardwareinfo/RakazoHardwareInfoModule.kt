package com.rakazo.hardwareinfo

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.StatFs
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/** Reads what decides which model fits this phone. A value the phone will not give is left out. */
class RakazoHardwareInfoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RakazoHardwareInfo")

    AsyncFunction("read") {
      val context = appContext.reactContext
      val reading = mutableMapOf<String, Any>(
        "platform" to "android",
        "osVersion" to Build.VERSION.RELEASE,
        "isEmulator" to isEmulator(),
      )
      val memory = context?.let { readMemory(it) }
      if (memory != null) {
        reading["totalRamBytes"] = memory.totalMem.toDouble()
        reading["availableBytes"] = memory.availMem.toDouble()
      }
      context?.let { runCatching { StatFs(it.filesDir.path).availableBytes.toDouble() }.getOrNull() }
        ?.let { reading["freeStorageBytes"] = it }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.SOC_MODEL != Build.UNKNOWN) {
        reading["socModel"] = Build.SOC_MODEL
      }
      reading["hardware"] = Build.HARDWARE
      cpuFeatures()?.let { reading["cpuFeatures"] = it }
      maxFreqMhz()?.let { reading["maxFreqMhz"] = it.toDouble() }
      reading
    }
  }

  private fun readMemory(context: Context): ActivityManager.MemoryInfo? = runCatching {
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
  }.getOrNull()

  private fun cpuFeatures(): List<String>? = runCatching {
    File("/proc/cpuinfo").useLines { lines ->
      lines.firstOrNull { it.startsWith("Features") }
        ?.substringAfter(':')
        ?.trim()
        ?.split(Regex("\\s+"))
        ?.filter { it.isNotEmpty() }
    }
  }.getOrNull()

  /** The fastest core's top speed; big cores are not always the last ones listed. */
  private fun maxFreqMhz(): Long? = runCatching {
    File("/sys/devices/system/cpu").listFiles { file -> file.name.matches(Regex("cpu\\d+")) }
      ?.mapNotNull { File(it, "cpufreq/cpuinfo_max_freq").takeIf(File::canRead)?.readText()?.trim()?.toLongOrNull() }
      ?.maxOrNull()
      ?.div(1000)
  }.getOrNull()

  private fun isEmulator(): Boolean =
    Build.FINGERPRINT.startsWith("generic") ||
      Build.FINGERPRINT.contains("emulator") ||
      Build.HARDWARE.contains("goldfish") ||
      Build.HARDWARE.contains("ranchu") ||
      Build.PRODUCT.contains("sdk")
}

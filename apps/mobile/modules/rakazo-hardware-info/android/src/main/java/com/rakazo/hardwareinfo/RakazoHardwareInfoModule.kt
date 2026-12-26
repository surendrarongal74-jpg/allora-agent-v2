package com.rakazo.hardwareinfo

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.StatFs
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Reads what decides which model fits this phone. A value the phone will not give is left out.
 * Also reports memory pressure: React Native's AppState only sends `memoryWarning` on iOS, so Android's
 * critical trim levels are forwarded here for the app to free its on-device model.
 */
class RakazoHardwareInfoModule : Module() {
  private var memoryCallbacks: ComponentCallbacks2? = null

  override fun definition() = ModuleDefinition {
    Name("RakazoHardwareInfo")

    Events("onMemoryPressure")

    OnStartObserving {
      val context = appContext.reactContext?.applicationContext ?: return@OnStartObserving
      if (memoryCallbacks != null) return@OnStartObserving
      val callbacks = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
          if (isCriticalTrim(level)) sendEvent("onMemoryPressure", mapOf("level" to level))
        }

        @Suppress("OVERRIDE_DEPRECATION")
        override fun onLowMemory() {
          sendEvent("onMemoryPressure", mapOf("level" to ComponentCallbacks2.TRIM_MEMORY_COMPLETE))
        }

        override fun onConfigurationChanged(newConfig: Configuration) = Unit
      }
      context.registerComponentCallbacks(callbacks)
      memoryCallbacks = callbacks
    }

    OnStopObserving {
      val callbacks = memoryCallbacks ?: return@OnStopObserving
      appContext.reactContext?.applicationContext?.unregisterComponentCallbacks(callbacks)
      memoryCallbacks = null
    }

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

  /** Levels at which the system is about to kill processes; lighter trims are left alone. */
  @Suppress("DEPRECATION")
  private fun isCriticalTrim(level: Int): Boolean =
    level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
      level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE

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

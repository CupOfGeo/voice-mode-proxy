import ExpoModulesCore

/// JS face of PhoneSttEngine: start/stop and an "onPhrase" event per result.
public class PhoneSttModule: Module {
  private var engine: AnyObject?

  public func definition() -> ModuleDefinition {
    Name("PhoneStt")
    Events("onPhrase", "onError")

    Function("isAvailable") { () -> Bool in
      if #available(iOS 26, *) { return PhoneSttEngine.isAvailable }
      return false
    }

    AsyncFunction("start") { () async throws in
      guard #available(iOS 26, *) else { throw Exception(name: "Unavailable", description: "needs iOS 26") }
      if let old = engine as? PhoneSttEngine { await old.stop() }
      let e = PhoneSttEngine()
      engine = e
      try await e.start(
        onPhrase: { [weak self] p in
          self?.sendEvent("onPhrase", ["text": p.text, "isFinal": p.isFinal, "confidence": p.confidence ?? -1])
        },
        onError: { [weak self] message in self?.sendEvent("onError", ["message": message]) }
      )
    }

    AsyncFunction("stop") { () async in
      if #available(iOS 26, *) { await (engine as? PhoneSttEngine)?.stop() }
      engine = nil
    }
  }
}

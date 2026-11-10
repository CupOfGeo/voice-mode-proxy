import AVFoundation
import Speech

/// On-device speech recognition with Apple's SpeechAnalyzer (iOS 26). Prototype for #7.
///
/// Its own AVAudioEngine taps the mic in the audio session the app already configured
/// (playAndRecord + voiceChat, player.ts); each buffer is converted to the analyzer's
/// format and fed in. Results come back as phrases: volatile ones while you talk, then one
/// final per phrase with the mean word confidence.
/// No Expo imports here, so it typechecks on its own with swiftc.
@available(iOS 26, *)
final class PhoneSttEngine {
  struct Phrase {
    let text: String
    let isFinal: Bool
    /// Mean of the per-word confidences, 0...1; nil when the result carries none.
    let confidence: Double?
  }

  struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
  }

  static var isAvailable: Bool { SpeechTranscriber.isAvailable }

  private let engine = AVAudioEngine()
  private var analyzer: SpeechAnalyzer?
  private var input: AsyncStream<AnalyzerInput>.Continuation?

  func start(onPhrase: @escaping (Phrase) -> Void, onError: @escaping (String) -> Void) async throws {
    // ponytail: unsure SpeechAnalyzer needs this; asking costs one prompt, a missing grant costs a rebuild
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      _ = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
    }
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale.current) else {
      throw Failure("no on-device speech model for \(Locale.current.identifier)")
    }
    let transcriber = SpeechTranscriber(
      locale: locale,
      transcriptionOptions: [],
      // Without fastResults, results come in bursts about 4 s apart, longer than the pause
      // setting, so phoneStt.ts sends mid-sentence.
      reportingOptions: [.volatileResults, .fastResults],
      attributeOptions: [.transcriptionConfidence]
    )
    // The model is shared system-wide; this only downloads when it is missing.
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      try await request.downloadAndInstall()
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      throw Failure("no audio format for the speech model")
    }

    let mic = engine.inputNode.outputFormat(forBus: 0)
    guard mic.sampleRate > 0 else { throw Failure("no mic input (audio session not active?)") }
    guard let converter = AVAudioConverter(from: mic, to: format) else {
      throw Failure("cannot convert \(mic) to \(format)")
    }

    let (stream, continuation) = AsyncStream.makeStream(of: AnalyzerInput.self)
    let analyzer = SpeechAnalyzer(inputSequence: stream, modules: [transcriber])
    try await analyzer.prepareToAnalyze(in: format)
    self.analyzer = analyzer
    input = continuation

    Task {
      do {
        for try await result in transcriber.results {
          onPhrase(Phrase(text: String(result.text.characters), isFinal: result.isFinal, confidence: Self.meanConfidence(result.text)))
        }
      } catch {
        onError("\(error)")
      }
    }

    engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: mic) { buffer, _ in
      if let converted = Self.convert(buffer, with: converter, to: format) {
        continuation.yield(AnalyzerInput(buffer: converted))
      }
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      await stop()
      throw error
    }
  }

  func stop() async {
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    input?.finish()
    input = nil
    try? await analyzer?.finalizeAndFinishThroughEndOfInput()
    analyzer = nil
  }

  private static func meanConfidence(_ text: AttributedString) -> Double? {
    let values = text.runs.compactMap { $0[AttributeScopes.SpeechAttributes.ConfidenceAttribute.self] }
    return values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
  }

  private static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 1
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
    var fed = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if fed {
        status.pointee = .noDataNow
        return nil
      }
      fed = true
      status.pointee = .haveData
      return buffer
    }
    return error == nil && out.frameLength > 0 ? out : nil
  }
}

Pod::Spec.new do |s|
  s.name           = 'PhoneStt'
  s.version        = '0.1.0'
  s.summary        = 'On-device speech recognition with SpeechAnalyzer (iOS 26), prototype for #7'
  s.author         = 'George Mazzeo'
  s.homepage       = 'https://github.com/CupOfGeo/voice-mode-proxy'
  s.license        = 'MIT'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end

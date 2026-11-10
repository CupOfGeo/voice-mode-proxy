from voice_mode_proxy.tts import english_g2p


def test_past_tense_read_and_dollars():
    g2p = english_g2p()
    assert "ɹˈɛd" in g2p("I read it yesterday.")[0]
    assert "dˈɑləɹz" in g2p("It costs $100.")[0]

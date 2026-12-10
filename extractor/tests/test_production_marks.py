# -*- coding: utf-8 -*-
"""Tests for production-mark detection via textrepair module."""

import textrepair as t


def test_known_production_marks():
    assert t.is_production_mark("Pasting Side") is True
    assert t.is_production_mark("stereo print") is True
    assert t.is_production_mark("Die Line") is True
    assert t.is_production_mark("VARNISH FREE") is True


def test_production_mark_with_short_suffix():
    # Short suffix OK (e.g. "Pasting Side 1")
    assert t.is_production_mark("Pasting Side 1") is True


def test_long_suffix_is_not_production_mark():
    # A full sentence starting with a production term is artwork copy, not a mark.
    assert t.is_production_mark("Stereo printing instructions are documented") is False


def test_artwork_copy_not_production_mark():
    assert t.is_production_mark("Composición del producto") is False
    assert t.is_production_mark("Ibuprofen 400 mg tablets") is False


def test_looks_like_production_mark():
    # Annotation-colored short English phrase NOT in the vocabulary -> near-miss
    assert t.looks_like_production_mark("Laser Score", "#0000ff") is True
    # Same text in non-annotation colour -> not flagged
    assert t.looks_like_production_mark("Laser Score", "#231f20") is False
    # Actual production mark -> already caught, not a near-miss
    assert t.looks_like_production_mark("Pasting Side", "#0000ff") is False


if __name__ == "__main__":
    test_known_production_marks()
    test_production_mark_with_short_suffix()
    test_long_suffix_is_not_production_mark()
    test_artwork_copy_not_production_mark()
    test_looks_like_production_mark()
    print("All production-mark tests passed.")

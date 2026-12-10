# -*- coding: utf-8 -*-
"""Tests for mojibake / ligature repair via textrepair module."""

import textrepair as t


def test_known_correction():
    # Key in KNOWN_CORRECTIONS: 'con\ufffdene' -> 'contiene'
    repaired, was_repaired, repairs, confidence = t.repair_text("con\ufffdene")
    assert repaired == "contiene"
    assert was_repaired is True
    assert confidence == "high"


def test_standard_ligatures():
    repaired, was_repaired, repairs, confidence = t.repair_text("\ufb01nish")
    assert repaired == "finish"
    assert was_repaired is True
    assert confidence == "high"

    repaired, was_repaired, repairs, confidence = t.repair_text("\ufb02oor")
    assert repaired == "floor"
    assert was_repaired is True


def test_clean_text_unchanged():
    repaired, was_repaired, repairs, confidence = t.repair_text("Composición normal")
    assert repaired == "Composición normal"
    assert was_repaired is False
    assert confidence is None


def test_guessed_ti_ligature():
    # Single U+FFFD between two letters -> guessed "ti"
    repaired, was_repaired, repairs, confidence = t.repair_text("ac\ufffdvo")
    # This matches KNOWN_CORRECTIONS -> "activo", so confidence is "high"
    assert repaired == "activo"
    assert was_repaired is True


def test_repair_mojibake_noop_on_clean():
    text, repairs = t.repair_mojibake("normal text")
    assert text == "normal text"
    assert repairs == []


if __name__ == "__main__":
    test_known_correction()
    test_standard_ligatures()
    test_clean_text_unchanged()
    test_guessed_ti_ligature()
    test_repair_mojibake_noop_on_clean()
    print("All mojibake tests passed.")

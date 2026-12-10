# -*- coding: utf-8 -*-
"""Tests for is_dimension_near_miss via textrepair module."""

import textrepair as t


def test_header_dimension_exempt():
    # A dimension in the header is a declared field value, never a near-miss.
    assert t.is_dimension_near_miss("60 mm", "#231f20", in_header=True) is False


def test_body_dimension_unknown_color_is_near_miss():
    # Body dimension in a non-annotation colour -> near-miss.
    assert t.is_dimension_near_miss("60 mm", "#231f20", in_header=False) is True


def test_body_dimension_annotation_color_not_near_miss():
    # Body dimension in a known annotation colour -> filtered as annotation, not near-miss.
    assert t.is_dimension_near_miss("60 mm", "#1a6ea6", in_header=False) is False


if __name__ == "__main__":
    test_header_dimension_exempt()
    test_body_dimension_unknown_color_is_near_miss()
    test_body_dimension_annotation_color_not_near_miss()
    print("All dimension-near-miss tests passed.")

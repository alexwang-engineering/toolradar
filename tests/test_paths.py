import paths


def test_from_source_the_list_stays_beside_the_code(tmp_path):
    assert paths.data_dir(frozen=False, bundled=tmp_path) == tmp_path


def test_the_packaged_app_starts_with_the_bundled_list_and_keeps_its_own(tmp_path):
    bundled, support = tmp_path / "app", tmp_path / "support"
    bundled.mkdir()
    (bundled / "tools.json").write_text("first")
    assert paths.data_dir(True, support, bundled) == support
    assert (support / "tools.json").read_text() == "first"
    (support / "tools.json").write_text("collected since")
    paths.data_dir(True, support, bundled)
    assert (support / "tools.json").read_text() == "collected since"

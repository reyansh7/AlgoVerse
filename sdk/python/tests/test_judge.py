from algoverse.judge import compare_output, load_cases, normalize


def test_normalize_ignores_trailing_space_and_a_final_newline():
    assert normalize("1 2 3 \n") == normalize("1 2 3")
    assert normalize("1 2 3\r\n") == "1 2 3"


def test_compare_output_rejects_a_different_order():
    assert compare_output("1 2 3 4 5\n", "1 2 3 4 5")
    assert not compare_output("1 2 4 3 5\n", "1 2 3 4 5\n")


def test_load_cases_reads_input_and_output(tmp_path):
    path = tmp_path / "cases.json"
    path.write_text('{"cases":[{"name":"sample","input":"1\\n","output":"1\\n"}]}', encoding="utf-8")
    cases = load_cases(path)
    assert cases == [{"name": "sample", "input": "1\n", "output": "1\n"}]

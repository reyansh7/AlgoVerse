"""Field readers for libstdc++ deque, map and set. No inferior call."""

from algoverse.adapters.cxx_containers import _cxx_deque, _cxx_list, _tmpl_args
from algoverse.adapters.gdbmi import _cxx_container, _cxx_hash, line_idents


def test_template_args_stop_at_the_matching_bracket():
    text = "type = std::map<int, int, std::less<int>, std::allocator<std::pair<int const, int> > >"
    assert _tmpl_args(text, "map") == ["int", "int", "std::less<int>", "std::allocator<std::pair<int const, int> >"]
    assert _tmpl_args(text, "set") is None


def test_a_finished_line_is_reread_on_the_next_stop():
    assert "xs" in line_idents("xs.push_back(1);")
    assert "pq" in line_idents("pq.pop();")
    assert "return" not in line_idents("return xs[0];")


def test_deque_reads_the_live_range():
    mem = {
        "(d)._M_impl._M_start._M_node": "0x3000",
        "(d)._M_impl._M_finish._M_node": "0x3000",
        "((d)._M_impl._M_finish._M_cur)-((d)._M_impl._M_start._M_cur)": "2",
        "*((d)._M_impl._M_start._M_cur)@2": "{5, 8}",
    }

    def evaluate(expr: str):
        return mem.get(expr)

    assert _cxx_deque(evaluate, "d") == [5, 8]
    assert _cxx_container(evaluate, "d") == ([5, 8], "deque")


def test_a_deque_is_not_read_as_the_words_after_its_block():
    def evaluate(expr: str):
        if expr == "(d)._M_impl._M_start._M_node":
            return "0x3000"
        if expr == "(d)._M_impl._M_finish._M_node":
            return "0x3000"
        if expr.endswith("._M_cur)-((d)._M_impl._M_start._M_cur)"):
            return "2"
        if expr.startswith("*((d)._M_impl._M_start._M_cur)@"):
            return "{5, 8}"
        if "_M_start" in expr and "_M_node" not in expr and "_M_cur" not in expr:
            return "{5, -1414812757}"
        return None

    assert _cxx_container(evaluate, "d") == ([5, 8], "deque")


def test_deque_reads_the_next_block_when_the_first_one_ends():
    mem = {
        "(d)._M_impl._M_start._M_node": "0x1000",
        "(d)._M_impl._M_finish._M_node": "0x1008",
        "((d)._M_impl._M_finish._M_node)-((d)._M_impl._M_start._M_node)": "1",
        "((d)._M_impl._M_start._M_last)-((d)._M_impl._M_start._M_first)": "4",
        "((d)._M_impl._M_start._M_last)-((d)._M_impl._M_start._M_cur)": "2",
        "((d)._M_impl._M_finish._M_cur)-((d)._M_impl._M_finish._M_first)": "1",
        "*((d)._M_impl._M_start._M_cur)@2": "{1, 2}",
        "*((d)._M_impl._M_finish._M_first)@1": "5",
    }

    def evaluate(expr: str):
        return mem.get(expr)

    assert _cxx_deque(evaluate, "d") == [1, 2, 5]


def test_list_walks_the_sentinel_chain():
    text = "type = std::__cxx11::list<int, std::allocator<int> >"
    mem = {
        "(xs)._M_impl._M_node._M_size": "2",
        "&(xs)._M_impl._M_node": "0x10",
        "(xs)._M_impl._M_node._M_next": "0x20",
        "*(int*)((std::_List_node<int >*)0x20)->_M_storage._M_storage": "5",
        "((std::__detail::_List_node_base*)0x20)->_M_next": "0x30",
        "*(int*)((std::_List_node<int >*)0x30)->_M_storage._M_storage": "8",
        "((std::__detail::_List_node_base*)0x30)->_M_next": "0x10",
    }

    def evaluate(expr: str):
        return mem.get(expr)

    assert _cxx_list(evaluate, "xs", text) == [5, 8]
    assert _cxx_container(evaluate, "xs", text) == ([5, 8], "list")


def test_unordered_map_walks_the_element_chain():
    text = "type = std::unordered_map<int, int, std::hash<int>, std::equal_to<int>, std::allocator<std::pair<int const, int> > >"
    cast = "std::pair<int const, int>"
    mem = {
        "(m)._M_h._M_element_count": "1",
        "(m)._M_h._M_before_begin._M_nxt": "0x40",
        f"*({cast}*)((std::__detail::_Hash_node<{cast}, false>*)0x40)->_M_storage._M_storage": "{first = 2, second = 9}",
        "((std::__detail::_Hash_node_base*)0x40)->_M_nxt": "0x0",
    }

    def evaluate(expr: str):
        return mem.get(expr)

    assert _cxx_hash(evaluate, "m", text) == ("map", [(2, 9)])
    assert _cxx_container(evaluate, "m", text) == ([(2, 9)], "map")
    assert _tmpl_args(text, "map") is None


def test_unordered_map_of_vectors_pair_lvalues_use_node_base_offset():
    """Nested vector values: GDB cannot cast ``_Hash_node<pair<K,vector>>``; use base size."""
    from algoverse.adapters.cxx_values import map_entries

    text = (
        "type = std::unordered_map<int, std::vector<int, std::allocator<int> >, std::hash<int>, "
        "std::equal_to<int>, std::allocator<std::pair<int const, std::vector<int, std::allocator<int> > > > >"
    )
    pair = "std::pair<int const, std::vector<int, std::allocator<int> > >"
    cell = f"(*({pair}*)(0x40 + sizeof(std::__detail::_Hash_node_base)))"
    mem = {
        "(m)._M_h._M_element_count": "1",
        "(m)._M_h._M_before_begin._M_nxt": "0x40",
        f"({cell}).first": "0",
        "((std::__detail::_Hash_node_base*)0x40)->_M_nxt": "0x0",
    }

    def evaluate(expr: str):
        return mem.get(expr)

    assert map_entries(evaluate, "m", text, 64) == [cell]

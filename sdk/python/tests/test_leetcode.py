from algoverse.leetcode import build, dump, run_one


def test_list_and_tree_round_trip():
    node = build({"type": "ListNode", "value": [2, 4, 3]})
    assert dump(node) == {"type": "ListNode", "value": [2, 4, 3]}
    tree = build({"type": "TreeNode", "value": [1, 2, 3, None, 4]})
    assert dump(tree) == {"type": "TreeNode", "value": [1, 2, 3, None, 4]}


def test_solution_method_accepts_a_matrix_and_a_list(tmp_path):
    src = tmp_path / "solution.py"
    src.write_text(
        "class Solution:\n"
        "    def twoSum(self, nums, target):\n"
        "        for i in range(len(nums)):\n"
        "            for j in range(i + 1, len(nums)):\n"
        "                if nums[i] + nums[j] == target:\n"
        "                    return [i, j]\n"
        "    def add(self, a, b):\n"
        "        out = []\n"
        "        carry = 0\n"
        "        while a or b or carry:\n"
        "            carry += (a.val if a else 0) + (b.val if b else 0)\n"
        "            out.append(carry % 10)\n"
        "            carry //= 10\n"
        "            a = a.next if a else None\n"
        "            b = b.next if b else None\n"
        "        head = None\n"
        "        for val in reversed(out):\n"
        "            head = ListNode(val, head)\n"
        "        return head\n"
        "class ListNode:\n"
        "    def __init__(self, val=0, next=None):\n"
        "        self.val = val\n"
        "        self.next = next\n",
        encoding="utf-8",
    )
    got = run_one(src, {"name": "sum", "class": "Solution", "method": "twoSum", "args": [[2, 7, 11, 15], 9], "output": [0, 1]})
    assert got["ok"]
    linked = run_one(src, {
        "name": "add",
        "class": "Solution",
        "method": "add",
        "args": [
            {"type": "ListNode", "value": [2, 4, 3]},
            {"type": "ListNode", "value": [5, 6, 4]},
        ],
        "output": {"type": "ListNode", "value": [7, 0, 8]},
    })
    assert linked["ok"], linked

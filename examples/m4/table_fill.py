"""M4 example: a dynamic-programming table (longest common subsequence length).

The Studio draws the list of row lists as a table because the trace shows
row lists of one shape written cell by cell, not because of any name.
"""

from algoverse import trace


@trace
def common_length(a, b):
    rows, cols = len(a) + 1, len(b) + 1
    table = [[0] * cols for _ in range(rows)]
    for i in range(1, rows):
        for j in range(1, cols):
            if a[i - 1] == b[j - 1]:
                table[i][j] = table[i - 1][j - 1] + 1
            else:
                table[i][j] = max(table[i - 1][j], table[i][j - 1])
    return table[rows - 1][cols - 1]


if __name__ == "__main__":
    print(common_length("ABCBDA", "BDCABA"))

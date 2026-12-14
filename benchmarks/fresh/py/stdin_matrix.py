def main():
    r, c = map(int, input().split())
    grid = [list(map(int, input().split())) for _ in range(r)]
    row_sums = [sum(row) for row in grid]
    col_sums = [sum(grid[i][j] for i in range(r)) for j in range(c)]
    print("rows", row_sums)
    print("cols", col_sums)
    diag = sum(grid[i][i] for i in range(min(r, c)))
    print("diag", diag)


main()

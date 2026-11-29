from algoverse import visualize

@visualize
def find_max(arr):
    max_value = arr[0]

    for i in range(1, len(arr)):
        if arr[i] > max_value:
            max_value = arr[i]

    return max_value


if __name__ == "__main__":
    print(find_max([7, 3, 12, 5, 19, 2, 14]))
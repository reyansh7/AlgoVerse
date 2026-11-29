from algoverse import visualize

@visualize(algorithm="find_max", open_player=False, write=True, out="find_max.trace.json")
def find_max(arr):
    max_value = arr[0]

    for i in range(1, len(arr)):
        if arr[i] > max_value:
            max_value = arr[i]

    return max_value

result = find_max([3, 7, 1, 12, 5])
print(f"Result: {result}")
from algoverse import visualize
from algoverse.trace import reduceTrace

# Re-run to get the trace object
@visualize(algorithm="find_max", open_player=False, write=False)
def find_max(arr):
    max_value = arr[0]
    for i in range(1, len(arr)):
        if arr[i] > max_value:
            max_value = arr[i]
    return max_value

result = find_max([7, 3, 12, 5, 19, 2, 14])
print(f"Result: {result}")

tr = find_max.last_trace
doc = tr.to_dict()
print(f"Events: {len(doc['events'])}")

# Reduce to frames
frames = reduceTrace(doc)
print(f"Frames: {len(frames)}")

# Check each frame
for i, frame in enumerate(frames):
    if frame.operation in ('compare', 'assign'):
        print(f"\nFrame {i} (step {frame.step}, line {frame.line}):")
        print(f"  Operation: {frame.operation}")
        print(f"  Description: {frame.description}")
        print(f"  Variables: {frame.variables}")
        print(f"  Highlights: indices={frame.highlights.indices}, kinds={frame.highlights.indexKinds}")
        if 'max_value' in frame.variables:
            print(f"  max_value = {frame.variables['max_value']}")
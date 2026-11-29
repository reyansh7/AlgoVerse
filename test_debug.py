from algoverse.instrument.structures.array import TraceArray
from algoverse.recorder import Trace

# Simple test
tr = Trace("test", metadata={"initial": {"array": [3, 7, 1, 12, 5]}})
arr = TraceArray([3, 7, 1, 12, 5], trace=tr, name="array", emit_compare=True)

print("Step 1: arr[0]")
val0 = arr[0]
print(f"  val0 = {val0}, type = {type(val0)}")

print("Step 2: max_value = val0")
max_value = val0
print(f"  max_value = {max_value}, type = {type(max_value)}")

print("Step 3: arr[1]")
val1 = arr[1]
print(f"  val1 = {val1}, type = {type(val1)}")

print("Step 4: val1 > max_value")
result = val1 > max_value
print(f"  result = {result}")

print("Step 5: arr[2]")
val2 = arr[2]
print(f"  val2 = {val2}, type = {type(val2)}")

print("Step 6: val2 > max_value")
result = val2 > max_value
print(f"  result = {result}")

print("\nEvents:")
import json
doc = tr.to_dict()
print(json.dumps(doc["events"], indent=2))
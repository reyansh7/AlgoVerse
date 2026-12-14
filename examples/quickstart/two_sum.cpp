#include <iostream>
#include <unordered_map>
#include <vector>

std::vector<int> twoSum(const std::vector<int>& nums, int target) {
    std::unordered_map<int, int> seen;
    for (int i = 0; i < static_cast<int>(nums.size()); i++) {
        auto found = seen.find(target - nums[i]);
        if (found != seen.end()) {
            return {found->second, i};
        }
        seen[nums[i]] = i;
    }
    return {};
}

int main() {
    std::vector<int> nums = {2, 7, 11, 15};
    std::vector<int> answer = twoSum(nums, 9);
    std::cout << answer[0] << " " << answer[1] << std::endl;
    return 0;
}

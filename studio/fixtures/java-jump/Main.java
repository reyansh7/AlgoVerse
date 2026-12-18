
class Solution {
    public int jump(int[] nums) {
        int n = nums.length;
        int r = 0;
        int l = 0;
        int jump = 0;

        while (r < n - 1) {
            int farthest = 0;

            for (int i = l; i <= r; i++) {
                farthest = Math.max(i + nums[i], farthest);
            }

            l = r + 1;
            r = farthest;
            jump++;
        }

        return jump;
    }
}

public class Main {
    public static void main(String[] args) {
        int[] nums = {2, 3, 1, 1, 4};

        Solution solution = new Solution();
        int result = solution.jump(nums);

        System.out.println(result);
    }
}

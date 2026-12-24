import type { Difficulty, Language } from '../types';

export interface SeedTestCase {
  input: string;
  expectedOutput: string;
  hidden: boolean;
}

export interface SeedProblem {
  slug: string;
  title: string;
  difficulty: Difficulty;
  statement: string;
  constraints: string;
  inputFormat: string;
  outputFormat: string;
  starterCode: Record<Language, string>;
  testCases: SeedTestCase[];
}

/** First two cases are visible samples, the rest are hidden edge cases. */
function cases(pairs: Array<[string, string]>): SeedTestCase[] {
  return pairs.map(([input, expectedOutput], i) => ({ input, expectedOutput, hidden: i >= 2 }));
}

// ---------------------------------------------------------------------------
// Starter templates. Each reads stdin, calls a stubbed solve(), prints result.
// ---------------------------------------------------------------------------

/** Input: n, then n ints, then a target int. */
function arrayTargetTemplates(opts: {
  pyRet: string;
  pyPrint: string;
  cppRetType: string;
  cppRet: string;
  cppCall: string;
  javaRetType: string;
  javaRet: string;
  javaCall: string;
}): Record<Language, string> {
  return {
    python: `import sys


def solve(nums, target):
    # TODO: implement
    return ${opts.pyRet}


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    target = int(data[1 + n])
    result = solve(nums, target)
    print(${opts.pyPrint})


main()
`,
    cpp: `#include <iostream>
#include <vector>
using namespace std;

${opts.cppRetType} solve(vector<int>& nums, int target) {
    // TODO: implement
    return ${opts.cppRet};
}

int main() {
    int n;
    cin >> n;
    vector<int> nums(n);
    for (int i = 0; i < n; i++) cin >> nums[i];
    int target;
    cin >> target;
    ${opts.cppCall}
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static ${opts.javaRetType} solve(int[] nums, int target) {
        // TODO: implement
        return ${opts.javaRet};
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] nums = new int[n];
        for (int i = 0; i < n; i++) nums[i] = sc.nextInt();
        int target = sc.nextInt();
        ${opts.javaCall}
    }
}
`,
  };
}

const twoSumStarter = arrayTargetTemplates({
  pyRet: '[0, 1]',
  pyPrint: 'result[0], result[1]',
  cppRetType: 'vector<int>',
  cppRet: '{0, 1}',
  cppCall: 'vector<int> r = solve(nums, target); cout << r[0] << " " << r[1] << endl;',
  javaRetType: 'int[]',
  javaRet: 'new int[]{0, 1}',
  javaCall: 'int[] r = solve(nums, target); System.out.println(r[0] + " " + r[1]);',
});

const binarySearchStarter = arrayTargetTemplates({
  pyRet: '-1',
  pyPrint: 'result',
  cppRetType: 'int',
  cppRet: '-1',
  cppCall: 'cout << solve(nums, target) << endl;',
  javaRetType: 'int',
  javaRet: '-1',
  javaCall: 'System.out.println(solve(nums, target));',
});

const coinChangeStarter = arrayTargetTemplates({
  pyRet: '-1',
  pyPrint: 'result',
  cppRetType: 'int',
  cppRet: '-1',
  cppCall: 'cout << solve(nums, target) << endl;',
  javaRetType: 'int',
  javaRet: '-1',
  javaCall: 'System.out.println(solve(nums, target));',
});

const maxSubarrayStarter: Record<Language, string> = {
  python: `import sys


def solve(nums):
    # TODO: implement
    return 0


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = [int(x) for x in data[1:1 + n]]
    print(solve(nums))


main()
`,
  cpp: `#include <iostream>
#include <vector>
using namespace std;

int solve(vector<int>& nums) {
    // TODO: implement
    return 0;
}

int main() {
    int n;
    cin >> n;
    vector<int> nums(n);
    for (int i = 0; i < n; i++) cin >> nums[i];
    cout << solve(nums) << endl;
    return 0;
}
`,
  java: `import java.util.*;

public class Main {
    static int solve(int[] nums) {
        // TODO: implement
        return 0;
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] nums = new int[n];
        for (int i = 0; i < n; i++) nums[i] = sc.nextInt();
        System.out.println(solve(nums));
    }
}
`,
};

function stringTemplates(retPy: string, retCpp: string, retJava: string, cppType: string, javaType: string, pyPrint: string, cppPrint: string, javaPrint: string): Record<Language, string> {
  return {
    python: `import sys


def solve(s):
    # TODO: implement
    return ${retPy}


def main():
    s = sys.stdin.readline().strip()
    result = solve(s)
    print(${pyPrint})


main()
`,
    cpp: `#include <iostream>
#include <string>
using namespace std;

${cppType} solve(const string& s) {
    // TODO: implement
    return ${retCpp};
}

int main() {
    string s;
    getline(cin, s);
    ${cppPrint}
    return 0;
}
`,
    java: `import java.util.*;

public class Main {
    static ${javaType} solve(String s) {
        // TODO: implement
        return ${retJava};
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String s = sc.hasNextLine() ? sc.nextLine().trim() : "";
        ${javaPrint}
    }
}
`,
  };
}

const validParenthesesStarter = stringTemplates(
  'False', 'false', 'false', 'bool', 'boolean',
  '"true" if result else "false"',
  'cout << (solve(s) ? "true" : "false") << endl;',
  'System.out.println(solve(s) ? "true" : "false");',
);

const longestSubstringStarter = stringTemplates(
  '0', '0', '0', 'int', 'int',
  'result',
  'cout << solve(s) << endl;',
  'System.out.println(solve(s));',
);

const mergeIntervalsStarter: Record<Language, string> = {
  python: `import sys


def solve(intervals):
    # TODO: implement. Return a list of [start, end] pairs.
    return intervals


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    intervals = [[int(data[1 + 2 * i]), int(data[2 + 2 * i])] for i in range(n)]
    for start, end in solve(intervals):
        print(start, end)


main()
`,
  cpp: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

vector<vector<int>> solve(vector<vector<int>>& intervals) {
    // TODO: implement
    return intervals;
}

int main() {
    int n;
    cin >> n;
    vector<vector<int>> intervals(n, vector<int>(2));
    for (int i = 0; i < n; i++) cin >> intervals[i][0] >> intervals[i][1];
    vector<vector<int>> merged = solve(intervals);
    for (auto& p : merged) cout << p[0] << " " << p[1] << "\\n";
    return 0;
}
`,
  java: `import java.util.*;

public class Main {
    static List<int[]> solve(int[][] intervals) {
        // TODO: implement
        return new ArrayList<>(Arrays.asList(intervals));
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[][] intervals = new int[n][2];
        for (int i = 0; i < n; i++) {
            intervals[i][0] = sc.nextInt();
            intervals[i][1] = sc.nextInt();
        }
        StringBuilder sb = new StringBuilder();
        for (int[] p : solve(intervals)) sb.append(p[0]).append(" ").append(p[1]).append("\\n");
        System.out.print(sb);
    }
}
`,
};

const numberOfIslandsStarter: Record<Language, string> = {
  python: `import sys


def solve(grid):
    # TODO: implement (4-directional connectivity)
    return 0


def main():
    data = sys.stdin.read().split()
    rows, cols = int(data[0]), int(data[1])
    grid = [list(data[2 + i]) for i in range(rows)]
    print(solve(grid))


main()
`,
  cpp: `#include <iostream>
#include <vector>
#include <string>
using namespace std;

int solve(vector<string>& grid) {
    // TODO: implement (4-directional connectivity)
    return 0;
}

int main() {
    int rows, cols;
    cin >> rows >> cols;
    vector<string> grid(rows);
    for (int i = 0; i < rows; i++) cin >> grid[i];
    cout << solve(grid) << endl;
    return 0;
}
`,
  java: `import java.util.*;

public class Main {
    static int solve(char[][] grid) {
        // TODO: implement (4-directional connectivity)
        return 0;
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int rows = sc.nextInt();
        int cols = sc.nextInt();
        char[][] grid = new char[rows][];
        for (int i = 0; i < rows; i++) grid[i] = sc.next().toCharArray();
        System.out.println(solve(grid));
    }
}
`,
};

// ---------------------------------------------------------------------------
// The 8 seeded problems.
// ---------------------------------------------------------------------------

export const SEED_PROBLEMS: SeedProblem[] = [
  {
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: 'EASY',
    statement:
      'Given an array of integers `nums` and an integer `target`, return the indices of the two numbers that add up to `target`. Exactly one valid pair exists. Print the smaller index first.',
    constraints: '2 <= n <= 10^4\n-10^9 <= nums[i] <= 10^9\nExactly one solution exists.',
    inputFormat: 'Line 1: n\nLine 2: n space-separated integers\nLine 3: target',
    outputFormat: 'Two space-separated 0-based indices i j with i < j.',
    starterCode: twoSumStarter,
    testCases: cases([
      ['4\n2 7 11 15\n9\n', '0 1'],
      ['3\n3 2 4\n6\n', '1 2'],
      ['2\n3 3\n6\n', '0 1'],
      ['5\n-1 -2 -3 -4 -5\n-8\n', '2 4'],
      ['6\n0 4 3 0 8 1\n0\n', '0 3'],
      ['5\n1 5 9 14 20\n34\n', '3 4'],
    ]),
  },
  {
    slug: 'valid-parentheses',
    title: 'Valid Parentheses',
    difficulty: 'EASY',
    statement:
      'Given a string containing only the characters `(`, `)`, `{`, `}`, `[` and `]`, determine whether it is valid. Brackets must be closed by the same type and in the correct order.',
    constraints: '1 <= length <= 10^4',
    inputFormat: 'A single line containing the bracket string.',
    outputFormat: 'Print `true` if the string is valid, otherwise `false`.',
    starterCode: validParenthesesStarter,
    testCases: cases([
      ['()\n', 'true'],
      ['()[]{}\n', 'true'],
      ['(]\n', 'false'],
      ['([)]\n', 'false'],
      ['{[]}\n', 'true'],
      [']\n', 'false'],
    ]),
  },
  {
    slug: 'binary-search',
    title: 'Binary Search',
    difficulty: 'EASY',
    statement:
      'Given a sorted (ascending) array of distinct integers and a `target`, return the index of `target` or `-1` if it is not present. Aim for O(log n).',
    constraints: '1 <= n <= 10^5\nAll values are distinct and sorted ascending.',
    inputFormat: 'Line 1: n\nLine 2: n sorted integers\nLine 3: target',
    outputFormat: 'The 0-based index of target, or -1.',
    starterCode: binarySearchStarter,
    testCases: cases([
      ['6\n-1 0 3 5 9 12\n9\n', '4'],
      ['6\n-1 0 3 5 9 12\n2\n', '-1'],
      ['1\n5\n5\n', '0'],
      ['1\n5\n-5\n', '-1'],
      ['5\n1 3 5 7 9\n1\n', '0'],
      ['5\n1 3 5 7 9\n9\n', '4'],
    ]),
  },
  {
    slug: 'maximum-subarray',
    title: 'Maximum Subarray',
    difficulty: 'MEDIUM',
    statement:
      'Given an integer array `nums`, find the contiguous non-empty subarray with the largest sum and print that sum.',
    constraints: '1 <= n <= 10^5\n-10^4 <= nums[i] <= 10^4',
    inputFormat: 'Line 1: n\nLine 2: n space-separated integers',
    outputFormat: 'The maximum subarray sum.',
    starterCode: maxSubarrayStarter,
    testCases: cases([
      ['9\n-2 1 -3 4 -1 2 1 -5 4\n', '6'],
      ['1\n1\n', '1'],
      ['5\n5 4 -1 7 8\n', '23'],
      ['3\n-3 -2 -5\n', '-2'],
      ['5\n-2 -1 -2 -3 -4\n', '-1'],
      ['8\n8 -19 5 -4 20 -3 1 -10\n', '21'],
    ]),
  },
  {
    slug: 'merge-intervals',
    title: 'Merge Intervals',
    difficulty: 'MEDIUM',
    statement:
      'Given a list of closed intervals, merge all overlapping intervals (intervals that touch, such as [1,4] and [4,5], overlap) and print the merged intervals sorted by start.',
    constraints: '1 <= n <= 10^4\n0 <= start <= end <= 10^4',
    inputFormat: 'Line 1: n\nNext n lines: `start end`',
    outputFormat: 'One merged interval per line as `start end`, sorted by start.',
    starterCode: mergeIntervalsStarter,
    testCases: cases([
      ['4\n1 3\n2 6\n8 10\n15 18\n', '1 6\n8 10\n15 18'],
      ['2\n1 4\n4 5\n', '1 5'],
      ['1\n1 2\n', '1 2'],
      ['3\n1 4\n0 4\n3 5\n', '0 5'],
      ['4\n1 4\n0 0\n5 6\n7 8\n', '0 0\n1 4\n5 6\n7 8'],
      ['5\n2 3\n4 5\n6 7\n8 9\n1 10\n', '1 10'],
    ]),
  },
  {
    slug: 'coin-change',
    title: 'Coin Change',
    difficulty: 'MEDIUM',
    statement:
      'Given coin denominations and a total `amount`, return the fewest number of coins needed to make up that amount, or `-1` if it is impossible. You have an infinite supply of each coin.',
    constraints: '1 <= coins <= 12\n1 <= coin value <= 2^31 - 1\n0 <= amount <= 10^4',
    inputFormat: 'Line 1: number of coin types\nLine 2: coin values\nLine 3: amount',
    outputFormat: 'Minimum number of coins, or -1.',
    starterCode: coinChangeStarter,
    testCases: cases([
      ['3\n1 2 5\n11\n', '3'],
      ['1\n2\n3\n', '-1'],
      ['1\n1\n0\n', '0'],
      ['3\n1 3 4\n6\n', '2'],
      ['4\n2 5 10 1\n27\n', '4'],
      ['2\n3 7\n11\n', '-1'],
    ]),
  },
  {
    slug: 'longest-substring-without-repeating',
    title: 'Longest Substring Without Repeating Characters',
    difficulty: 'MEDIUM',
    statement:
      'Given a string `s`, find the length of the longest substring that contains no repeated characters.',
    constraints: '1 <= length <= 5 * 10^4\nThe string has no spaces.',
    inputFormat: 'A single line containing the string s.',
    outputFormat: 'The length of the longest substring without repeating characters.',
    starterCode: longestSubstringStarter,
    testCases: cases([
      ['abcabcbb\n', '3'],
      ['bbbbb\n', '1'],
      ['pwwkew\n', '3'],
      ['a\n', '1'],
      ['dvdf\n', '3'],
      ['abba\n', '2'],
    ]),
  },
  {
    slug: 'number-of-islands',
    title: 'Number of Islands',
    difficulty: 'MEDIUM',
    statement:
      'Given a 2D grid of `1` (land) and `0` (water), count the number of islands. An island is formed by connecting adjacent land cells horizontally or vertically.',
    constraints: '1 <= rows, cols <= 300',
    inputFormat: 'Line 1: `rows cols`\nNext `rows` lines: a string of `cols` characters (0 or 1).',
    outputFormat: 'The number of islands.',
    starterCode: numberOfIslandsStarter,
    testCases: cases([
      ['4 5\n11110\n11010\n11000\n00000\n', '1'],
      ['4 5\n11000\n11000\n00100\n00011\n', '3'],
      ['1 1\n1\n', '1'],
      ['1 1\n0\n', '0'],
      ['3 3\n101\n010\n101\n', '5'],
      ['2 4\n1010\n0101\n', '4'],
    ]),
  },
];

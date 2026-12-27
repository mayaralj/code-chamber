// Imports
import { sleep } from "../../utils/timers.js";
import { buildPlayerList } from "../../utils/playerList.js";
import deleteRoom from "../../room/deleteRoom.js";
import { rooms } from "../../globals.js";
import { trackMatch } from "./roundUtils.js";
import db from "../../db.js";

// CONFIG
export const RESULTS_TIMER = 10 * 1000;
export const GAME_OVER_TIMER = 10 * 1000;
const DEFAULT_ROUND_DURATION_SEC = 300;
const MAX_EXEC_ADJUSTMENT = 10;

// Helper to calculate score based on results
export const calculateScore = (
  result,
  averageExecutionTime,
  roundDurationSec = DEFAULT_ROUND_DURATION_SEC,
) => {
  const { passed, testCasesPassed, executionTime, submitTime } = result;

  // Guard against division by zero if numOfTestCases is missing or 0
  const testCaseRatio =
    result.numOfTestCases > 0 ? testCasesPassed / result.numOfTestCases : 0;

  // Normalize submitTime as a fraction of the round duration (0 = instant, 1 = end of round)
  const safeDuration =
    roundDurationSec > 0 ? roundDurationSec : DEFAULT_ROUND_DURATION_SEC;
  const safeSubmitTime = Number.isFinite(submitTime) ? submitTime : 0;
  const timeFraction = Math.min(1, Math.max(0, safeSubmitTime / safeDuration));

  // Base correctness score: up to 50 for test case ratio + 30 bonus for passing all test cases (80 total)
  let score = testCaseRatio * 50 + (passed ? 30 : 0);

  if (passed) {
    // Submission speed bonus: up to +20 points for submitting quickly, 0 at end of round
    score += (1 - timeFraction) * 20;

    // Relative execution-time bonus/penalty, capped to [-10, +10] so ms differences never dominate
    if (averageExecutionTime > 0 && executionTime > 0) {
      const relativeDiff =
        (averageExecutionTime - executionTime) / averageExecutionTime;
      const execAdjustment = Math.max(
        -MAX_EXEC_ADJUSTMENT,
        Math.min(MAX_EXEC_ADJUSTMENT, relativeDiff * 15),
      );
      score += execAdjustment;
    }
  } else if (testCasesPassed > 0) {
    // Small speed penalty (up to -10) for partial credit submissions
    score -= timeFraction * 10;
  }

  // Clamp score to [0, 100] and round to nearest integer
  return Math.min(100, Math.max(0, Math.round(score)));
};

// Calculate scores
export const calculateAllScores = (io, code, roundData) => {
  // Compute effective round duration in seconds (falls back to default if timestamps aren't set)
  const roundDurationSec =
    roundData.roundStartTime && roundData.roundEndsAt
      ? (roundData.roundEndsAt - roundData.roundStartTime) / 1000
      : DEFAULT_ROUND_DURATION_SEC;

  // Calculate scores for all players
  if (roundData.roundResults) {
    roundData.roundResults.forEach((result) => {
      result.score = calculateScore(
        result,
        roundData.averageExecutionTime?.[result.languageUsed],
        roundDurationSec,
      );
    });
  }
};

// Send results
export const sendResults = async (io, code, roundData) => {
  const room = rooms[code];
  if (!room) {
    console.error(`Room ${code} not found for sending results`);
    return;
  }

  // Calculate results ends at
  roundData.resultsEndsAt = Date.now() + RESULTS_TIMER;
  // Send results to players in room
  io.to(code).emit("send-results", {
    results: roundData.roundResults,
    eliminatedPlayers:
      roundData?.eliminatedPlayers?.map((p) => p.username) || [],
    players: buildPlayerList(room),
    // if missed bullet also send that
    missedPlayer: roundData.missedPlayer?.username || null,
  });

  // Sleep for results timer duration
  await sleep(RESULTS_TIMER);
};

// Helper to mark room as is_completed in db
export const markRoomAsCompletedInDB = async (room) => {
  try {
    await db.query(`UPDATE rooms SET is_completed = TRUE WHERE room_id = $1`, [
      room.roomId,
    ]);
    console.log(`Room ${room.roomName} marked as completed in database`);
  } catch (error) {
    console.error(
      `Error marking room ${room.roomName} as completed in database:`,
      error,
    );
  }
};

// Game over helper
export const gameOver = async (io, code, roundData, winner) => {
  // Mark room as completed in db
  await markRoomAsCompletedInDB(rooms[code]);

  // Track match for winner
  if (winner) {
    const survivalTime = Math.round(
      (Date.now() - rooms[code].gameStartedAt) / 1000,
    );
    trackMatch(winner, rooms[code].roomId, true, survivalTime);
    // Send game over data
    roundData.gameOverEndsAt = Date.now() + GAME_OVER_TIMER;
    io.to(code).emit("game-over", {
      results: roundData.roundResults,
      eliminatedPlayers:
        roundData.eliminatedPlayers?.map((p) => p.username) || [],
      winner: winner?.username,
    });

    // Sleep for game over timer duration
    await sleep(GAME_OVER_TIMER);

    // Check if room still exists before deleting
    if (!rooms[code]) {
      return;
    }
  }

  // Delete room
  console.log(`Game over in room ${code}, deleting room`);
  deleteRoom(io, code, "Game over");
};

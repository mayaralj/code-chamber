// Imports
import { cancellableSleep } from "../../utils/timers.js";
import { buildPlayerList } from "../../utils/playerList.js";
import { rooms } from "../../globals.js";
import db from "../../db.js";
import { queueLeaderboard } from "../../leaderboard/precomputeLeaderboard.js";
import { queueLiveStats } from "../../liveStats/precomputeLiveStats.js";

// Config
export const ROUND_RECONNECT_TIMEOUT = 5 * 60 * 1000;

// Helper to wait for reconnecting players to reconnect or timeout
export const waitForReconnectingPlayers = async (io, code) => {
  // Get room and round data
  const room = rooms[code];
  if (!room) {
    console.log(`Room ${code} not found for waiting for reconnecting players`);
    return;
  }
  const roundData = room.roundData[room.currentRound];
  if (!roundData) {
    console.log(`Round data not found for room ${code}`);
    return;
  }

  // If any players are reconnecting, sleep until they reconnect or timeout
  const reconnectingPlayersCount = rooms[code].players.filter(
    (p) => p.isReconnecting,
  ).length;
  if (reconnectingPlayersCount > 0) {
    console.log(
      `Room ${code} has ${reconnectingPlayersCount} reconnecting players, waiting for them to reconnect...`,
    );
    io.to(code).emit("waiting-for-reconnect");
    // Store a cancellable sleep
    const { promise: reconnectSleepPromise, cancel: cancelReconnectSleep } =
      cancellableSleep(ROUND_RECONNECT_TIMEOUT);
    roundData.reconnectSleepCancel = cancelReconnectSleep;
    await reconnectSleepPromise;
    roundData.reconnectSleepCancel = null;
    console.log(
      `Room ${code} finished waiting for reconnecting players, continuing to process round`,
    );
    io.to(code).emit("players-reconnected", {
      players: buildPlayerList(rooms[code]),
    });
  }
};

// Build reconnecting data for the game so its easy to send to players that reconnet
export const buildReconnectData = (room, phase) => {
  // Gather base data
  const roundData = room.roundData[room.currentRound];
  const base = {
    phase,
    code: room.code,
    curRound: room.currentRound,
    players: buildPlayerList(room),
    question: roundData.question,
    beforeRoundEvents: roundData.roundEvents?.beforeRound,
  };

  if (
    phase === "countdown" ||
    phase === "game-started" ||
    phase === "new-round"
  ) {
    room.reconnectData = {
      ...base,
      endsAt: roundData.endsAt,
    };
  } else if (phase === "round-tick") {
    room.reconnectData = {
      ...base,
      roundEndsAt: roundData.roundEndsAt,
      timeMultiplier: roundData.roundEvents?.beforeRound?.fasterTimer || 1,
    };
  } else if (phase === "results") {
    room.reconnectData = {
      ...base,
      roundResults: roundData.roundResults,
      eliminatedPlayers: roundData.eliminatedPlayers,
      missedPlayer: roundData.missedPlayer,
      winner: roundData.winner,
    };
  }
};

// On first round start, emit game-started to all players
export const firstRoundStart = (io, code, roundData) => {
  // Build reconnect data
  buildReconnectData(rooms[code], "game-started");
  io.to(code).emit("game-started", {
    code,
    serverPlayers: buildPlayerList(rooms[code]),
    endsAt: roundData.endsAt,
    question: roundData.question,
    beforeRoundEvents: roundData.roundEvents?.beforeRound,
  });
};

// On every other round
export const otherRoundStart = (io, code, roundData, curRound) => {
  // Emit to each client that new round is starting and send updated player list
  // Build reconnect data
  buildReconnectData(rooms[code], "new-round");
  io.to(code).emit("new-round", {
    currentRound: curRound,
    newEndsAt: roundData.endsAt,
    question: roundData.question,
    beforeRoundEvents: roundData.roundEvents?.beforeRound,
    players: buildPlayerList(rooms[code]),
  });
};

// Helper to start round timer
export const startRoundTimer = async (io, code, roundData, ROUND_TIMER) => {
  // Grab round events
  const roundEvents = roundData.roundEvents;

  // Save start round time
  roundData.roundStartTime = Date.now();
  const timeMultiplier = roundEvents?.beforeRound?.fasterTimer || 1;
  roundData.roundEndsAt = Date.now() + ROUND_TIMER;

  // Start game timer
  buildReconnectData(rooms[code], "round-tick");
  io.to(code).emit("round-tick", {
    roundEndsAt: roundData.roundEndsAt, // No multiplier applied since it will handle it visually
    timeMultiplier,
  });

  // Update server with multiplier tho
  roundData.roundEndsAt = Date.now() + ROUND_TIMER / timeMultiplier;

  // Allow submissions now
  roundData.submissionsAllowed = true;

  // Wait for round timer to finish or be cancelled
  // Only start round timer if enough players are still in the room
  if (rooms[code].players.length > 1) {
    // Create a new promise and cancel function for the round timer
    const { promise: roundTimerPromise, cancel: cancelRoundTimer } =
      cancellableSleep(ROUND_TIMER / timeMultiplier);

    // Save the cancel function in the room so it can be cancelled if all players submit early
    roundData.cancelRoundTimer = cancelRoundTimer;
    await roundTimerPromise;
    // Clear the cancel function from the room
    roundData.cancelRoundTimer = null;
  }
};

// Helper to update matches table for player
export const trackMatch = async (player, roomId, isWinner, survivalTime) => {
  if (!player || !roomId) return;
  const isGuest = Boolean(player.isGuest || player.userId?.startsWith("guest"));
  if (!isGuest && !player.userId) return;
  if (isGuest && player.matchId == null) return;

  // Update the matches table for the player with the result of the match
  try {
    const queryResult =
      player.matchId != null
        ? await db.query(
            `UPDATE matches SET won = $1, survival_time = $2 WHERE id = $3`,
            [isWinner, survivalTime, player.matchId],
          )
        : await db.query(
            `UPDATE matches SET won = $1, survival_time = $2 WHERE room_id = $3 AND user_id = $4`,
            [isWinner, survivalTime, roomId, player.userId],
          );
    if (queryResult?.rowCount > 0) {
      if (!isGuest) {
        queueLeaderboard();
      }
      queueLiveStats();
    }
    console.log(
      `Updated match for player ${player.username} in room ${roomId}, won: ${isWinner}, survived: ${survivalTime}s`,
    );
  } catch (error) {
    console.error(
      `Error updating match for player ${player.username} in room ${roomId}:`,
      error,
    );
  }
};

// Helper to update submission_eliminations table
export const trackSubmissionElimination = async (
  submissionId,
  eliminatedIds = [],
) => {
  // Checks
  if (!eliminatedIds.length) {
    console.log("No eliminated players to track for submission", submissionId);
    return;
  }
  if (!submissionId) {
    console.log("No submission ID provided");
    return;
  }

  const values = [];
  const placeholders = eliminatedIds
    .map((userId) => {
      const isGuest = userId?.startsWith("guest");
      values.push(submissionId, isGuest ? null : userId, isGuest);
      return `($${values.length - 2}, $${values.length - 1}, $${values.length})`;
    })
    .join(", ");

  try {
    await db.query(
      `INSERT INTO submission_eliminations (submission_id, eliminated_user_id, eliminated_is_guest)
     VALUES ${placeholders}
     ON CONFLICT (submission_id, eliminated_user_id) DO NOTHING`,
      values,
    );
  } catch (error) {
    console.error(
      `Error inserting submission eliminations for submission ${submissionId}:`,
      error,
    );
  }
};

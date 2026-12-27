import db from "../../db.js";
import runCode from "../../executor/executor.js";
import { buildPlayerList } from "../../utils/playerList.js";
import { rooms } from "../../globals.js";
import { queueLeaderboard } from "../../leaderboard/precomputeLeaderboard.js";
import { queueLiveStats } from "../../liveStats/precomputeLiveStats.js";

// Config
const availableLanguages = ["javascript", "python", "cpp"];
export const MAX_CODE_LENGTH = 64 * 1024; // 64 KB

// Helper to notify players of code judging
export const notifyJudging = (io, socketId, room, code) => {
  // Build a player list with needed data
  const playerList = buildPlayerList(room);

  // Notify player that code is being judged (mainly needed for force submission because client handles on clicks)
  io.to(socketId).emit("code-judging");

  // Emit to all players with list of judging players
  io.to(code).emit("update-players", {
    players: playerList,
  });
};

// Helper to notify players of code submission
export const notifySubmission = (io, socketId, room, code, result) => {
  // Build a player list with needed data
  const playerList = buildPlayerList(room);

  // Extract test cases result
  const { testCasesResults } = result;

  // Notify player that code has been submitted + send test cases results
  console.log(
    `Notifying player ${socketId} of code submission with test cases results:`,
    testCasesResults,
  );
  io.to(socketId).emit("code-submitted", testCasesResults);

  // Emit to all players with list of submitted players
  io.to(code).emit("player-submitted", {
    // Used a specific event name because this will also update status bar, not just the player list
    playerSubmitted: {
      username: result.player.username,
      displayName: result.player.displayName,
    },
    players: playerList,
  });
};

// Helper to update players db with submission results
export const trackSubmission = async (player, result, roomId, roundNumber) => {
  // Validate
  if (!player) {
    console.log("No player to update submission for");
    return;
  }
  const isGuest = Boolean(player.isGuest || player.userId?.startsWith("guest"));
  if (!isGuest && !player.userId) {
    console.log("No player to update submission for");
    return;
  }
  if (!result) {
    console.log("No result to update submission for");
    return;
  }
  if (!roomId || !roundNumber) {
    console.log("No roomId or roundNumber to update submission for");
    return;
  }

  const {
    numOfTestCases,
    testCasesPassed,
    executionTime,
    submitTime,
    passed,
    languageUsed,
    difficulty,
  } = result;

  if (
    !Number.isFinite(testCasesPassed) ||
    (executionTime != null && !Number.isFinite(executionTime)) ||
    !Number.isFinite(submitTime) ||
    typeof passed !== "boolean" ||
    typeof languageUsed !== "string" ||
    typeof difficulty !== "string"
  ) {
    console.error(`Invalid submission stats for ${player.username}, skipping`);
    return;
  }

  const userId = isGuest ? null : player.userId;

  try {
    const { rows } = await db.query(
      `INSERT INTO submissions (
       user_id, room_id, round_number, language, difficulty, passed,
       execution_time, submit_time,  total_test_cases, test_cases_passed
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
      [
        userId,
        roomId,
        roundNumber,
        languageUsed,
        difficulty,
        passed,
        executionTime ?? null,
        submitTime,
        numOfTestCases,
        testCasesPassed,
      ],
    );
    if (!isGuest) {
      queueLeaderboard();
    }
    queueLiveStats();
    return rows?.[0]?.id;
  } catch (error) {
    console.error(
      `Error inserting submission for player ${player.username} in room ${roomId}:`,
      error,
    );
  }
};

// Helper to create dummy results (incase of failed code execution)
export const createDummyResult = (
  player,
  language,
  roundData,
  submitTime,
  numOfTestCases = 3,
) => {
  return {
    languageUsed: language,
    passed: false,
    testCasesPassed: 0,
    error: "Failed to run code",
    submitTime,
    player,
    difficulty: roundData.question.difficulty,
    numOfTestCases,
    executionTime: null, // Unknown keep at null
  };
};

// Helper to process player submission
export const processSubmission = async (
  io,
  code,
  player,
  codeInput,
  language,
  submitTime,
) => {
  // Get room
  const room = rooms[code];
  if (!room) {
    io.to(player.socketId).emit("submit-code-error", {
      message: "Room not found",
    });
    return;
  }
  // Ensure player hasnt been submitted or being processed
  const playerRoundData = player?.gameData?.roundData?.[room.currentRound];
  if (
    !playerRoundData ||
    playerRoundData.codeStatus === "submitted" ||
    playerRoundData.codeStatus === "judging"
  ) {
    return;
  }

  // Check if language is valid for this question
  if (typeof language !== "string" || !availableLanguages.includes(language)) {
    io.to(player.socketId).emit("submit-code-error", {
      message: "Invalid language",
    });
    return;
  }

  // Validate codeInput type and max length when provided
  if (
    codeInput !== undefined &&
    codeInput !== null &&
    (typeof codeInput !== "string" || codeInput.length > MAX_CODE_LENGTH)
  ) {
    io.to(player.socketId).emit("submit-code-error", {
      message: "Code submission is invalid or exceeds maximum length",
    });
    return;
  }

  // Get round data
  const roundData = room.roundData[room.currentRound];

  // Init round results
  if (!roundData.roundResults) {
    roundData.roundResults = [];
  }
  console.log(`Round difficulty: ${roundData.question.difficulty}`);
  // Mark player as judging
  playerRoundData.codeStatus = "judging";
  notifyJudging(io, player.socketId, room, code);

  // Get test cases and function name for this question
  let testCases = roundData.question.testCases;
  let functionName = roundData.question.functionName[language];

  // Run the code against the test cases (handle missing code gracefully)
  const result =
    codeInput !== undefined && codeInput !== null
      ? await runCode(language, codeInput, functionName, testCases)
      : createDummyResult(
          player,
          language,
          roundData,
          submitTime,
          testCases.length,
        );

  // Fill in the result object with additional information
  result.submitTime = submitTime;
  result.player = player;
  result.difficulty = roundData.question.difficulty;
  result.numOfTestCases = testCases.length;

  // Update player stats in the database
  // Dont update if internal execution error
  if (result?.error && result.error === "Failed to run code") {
    console.log(
      `Player ${player.username} had an internal execution error, skipping db update`,
    );
  } else {
    // Update the submission in the database and get the submission ID
    result.submissionId = await trackSubmission(
      player,
      result,
      room.roomId,
      room.currentRound,
    );
  }

  // Update player status
  playerRoundData.codeStatus = "submitted";
  notifySubmission(io, player.socketId, room, code, result);

  // Store results in current round results
  roundData.roundResults.push(result);

  // Update round results average execution time for this round for this specific language
  if (!roundData.averageExecutionTime) {
    roundData.averageExecutionTime = {};
  }
  const langExecTimes = roundData.roundResults
    .filter(
      (r) =>
        r.languageUsed === language &&
        Number.isFinite(r.executionTime) &&
        r.executionTime > 0,
    )
    .map((r) => r.executionTime);
  if (langExecTimes.length > 0) {
    const sum = langExecTimes.reduce((acc, t) => acc + t, 0);
    roundData.averageExecutionTime[language] = sum / langExecTimes.length;
  } else {
    roundData.averageExecutionTime[language] = 0;
  }

  return result;
};

// Helper to get player code
const getPlayerCode = (
  player,
  io,
  pendingCodeRequests,
  starterCode,
  timeout,
) => {
  return new Promise((resolve) => {
    // Time out after timeout (ms)
    const timeoutHandle = setTimeout(() => {
      pendingCodeRequests.delete(player.userId);
      resolve({
        player,
        codeInput: starterCode["javascript"],
        language: "javascript",
      });
    }, timeout);

    // Store the resolve function and timeout handle in the pendingCodeRequests map
    pendingCodeRequests.set(player.userId, { resolve, timeoutHandle });

    // Get target socket, io.to(socketid) wasnt working so get the socket directly from io.sockets.sockets
    const targetSocket = io.sockets.sockets.get(player.socketId);

    // Check socket exists
    if (!targetSocket) {
      clearTimeout(timeoutHandle);
      pendingCodeRequests.delete(player.userId);
      resolve({
        player,
        codeInput: starterCode["javascript"],
        language: "javascript",
      });
      return;
    }

    // Request current code
    targetSocket.emit("request-code", {}, (response) => {
      clearTimeout(timeoutHandle);
      pendingCodeRequests.delete(player.userId);
      resolve({
        player,
        codeInput: response?.codeInput,
        language: response?.language,
      });
    });
  });
};

const getUnsubmittedPlayers = (room, code, curRound) => {
  // List all unsubmitted players (not submitted and not judging)
  const unsubmittedPlayers = rooms[code].players.filter((p) => {
    const playerRoundData = p?.gameData?.roundData?.[curRound];
    return (
      playerRoundData?.codeStatus !== "submitted" &&
      playerRoundData?.codeStatus !== "judging"
    );
  });
  return unsubmittedPlayers;
};

// Helper to get player code all
export const getPlayerCodeAll = async (
  io,
  code,
  roundData,
  curRound,
  FORCE_SUBMIT_TIMEOUT,
) => {
  // Get all unsubmitted players
  const unsubmittedPlayers = getUnsubmittedPlayers(rooms[code], code, curRound);

  // Force submit all players
  const allPlayerCode = await Promise.all(
    unsubmittedPlayers.map((player) => {
      console.log(
        `Requesting force submit for player ${player.username} in room ${code}`,
      );
      return getPlayerCode(
        player,
        io,
        rooms[code].pendingCodeRequests,
        roundData.question.starterCode,
        FORCE_SUBMIT_TIMEOUT,
      );
    }),
  );

  // Return all player code
  return allPlayerCode;
};

// Helper to handle code submission (only from manual submission)
export const handleSubmitCode = async (io, socket, submitData) => {
  if (
    !submitData ||
    typeof submitData !== "object" ||
    Array.isArray(submitData)
  ) {
    socket.emit("submit-code-error", { message: "Invalid submission data" });
    return;
  }

  // Destructure submit data
  const { code, codeInput, language, timeSubmitted } = submitData;

  if (typeof code !== "string") {
    socket.emit("submit-code-error", { message: "Invalid room code" });
    return;
  }

  if (typeof language !== "string") {
    socket.emit("submit-code-error", { message: "Invalid language" });
    return;
  }

  if (
    codeInput !== undefined &&
    codeInput !== null &&
    (typeof codeInput !== "string" || codeInput.length > MAX_CODE_LENGTH)
  ) {
    socket.emit("submit-code-error", {
      message: "Code submission is invalid or exceeds maximum length",
    });
    return;
  }

  // Check if room is valid
  const room = rooms[code];
  if (!room) {
    socket.emit("submit-code-error", { message: "Room not found" });
    return;
  }

  // Check if player is valid and not already submitted or judging
  const player = room.players.find((p) => p.userId === socket.data.id);
  if (!player) {
    return;
  }
  // Check for reconnecting player
  if (player.isReconnecting) {
    return;
  }
  const playerRoundData = player?.gameData?.roundData?.[room.currentRound];
  if (
    !playerRoundData ||
    playerRoundData?.codeStatus === "submitted" ||
    playerRoundData?.codeStatus === "judging"
  ) {
    return;
  }

  // Get round data
  const roundData = room.roundData[room.currentRound];
  if (!roundData) {
    socket.emit("submit-code-error", { message: "No round data found" });
    return;
  }

  // Check if submissions are allowed
  if (!roundData.submissionsAllowed) {
    return;
  }

  // Validate time submitted
  if (typeof timeSubmitted !== "number" || isNaN(timeSubmitted)) {
    socket.emit("submit-code-error", { message: "Invalid time submitted" });
    return;
  }

  // Check if time submitted is way to off current time
  const currentTime = Date.now();
  if (Math.abs(timeSubmitted - currentTime) > 5000) {
    // 5 second window
    socket.emit("submit-code-error", {
      message: "Time submitted is out of bounds",
    });
    return;
  }

  // Get the submit time
  const roundStartTime = roundData.roundStartTime || Date.now();
  const submitTime = (timeSubmitted - roundStartTime) / 1000;

  // Init pending submissions map if not already
  if (!roundData.pendingSubmissions) {
    roundData.pendingSubmissions = new Map();
  }

  // Store submission promise
  const submissionPromise = processSubmission(
    io,
    code,
    player,
    codeInput,
    language,
    submitTime,
  );

  // Set in the map
  roundData.pendingSubmissions.set(player.socketId, submissionPromise);

  // Wait for submission to finish
  await submissionPromise;

  // Delete from the map
  roundData.pendingSubmissions.delete(player.socketId);

  // If all players have submitted, stop game timer to send all results
  if (
    room.players.every(
      (p) =>
        p?.gameData?.roundData?.[room.currentRound]?.codeStatus === "submitted",
    )
  ) {
    if (roundData.cancelRoundTimer) {
      console.log(
        `All players have submitted in room ${code}, cancelling round timer`,
      );
      roundData.cancelRoundTimer();
    }
  }
};

// Helper to force submit all players (used when round timer finishes)
export const forceSubmitAll = async (io, code, unsubmittedPlayersCode) => {
  // Calculate the submit time for force submission (time since round started)
  const roundData = rooms[code].roundData[rooms[code].currentRound];
  const roundStartTime = roundData.roundStartTime || Date.now();
  const submitTime = (Date.now() - roundStartTime) / 1000;

  // If last player remaining, force submit with solution code because it was unvoluntary (they were the only one left and didnt submit so submitting their code would be unfair)
  if (rooms[code].players.length === 1) {
    const solution =
      roundData.question.solutions?.[unsubmittedPlayersCode[0].language]?.[
        "optimal"
      ].code;
    await processSubmission(
      io,
      code,
      unsubmittedPlayersCode[0].player,
      solution || unsubmittedPlayersCode[0].codeInput,
      unsubmittedPlayersCode[0].language,
      submitTime,
    );
    return;
  }
  // Process all of the unsubmitted players code and force submit them
  await Promise.all(
    unsubmittedPlayersCode.map(({ player, codeInput, language }) => {
      console.log(`Force submitting player ${player.username} in room ${code}`);
      return processSubmission(
        io,
        code,
        player,
        codeInput,
        language,
        submitTime,
      );
    }),
  );
};

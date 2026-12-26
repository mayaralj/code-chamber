import { useNavigate } from "react-router";
import { useState, useRef, useEffect } from "react";
import { socket } from "../socket";
import usePageTitle from "../hooks/usePageTitle";

// Config
const CREATE_ROOM_TIMEOUT = 3000;
const MIN_ROOM_NAME_LENGTH = 3;
const MAX_ROOM_NAME_LENGTH = 20;

// Generate a UUID v4, falling back to getRandomValues on non-HTTPS origins (e.g. LAN mobile testing)
const generateRoomId = () => {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const CreateRoom = () => {
  // Page title
  usePageTitle("Create Room");

  // States
  const [roomName, setRoomName] = useState("");
  const [difficulty, setDifficulty] = useState("easy");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [isPublic, setIsPublic] = useState(true);
  const [createError, setCreateError] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // Refs
  const lastRoomIdRef = useRef(null);
  const isMountedRef = useRef(true);

  // Navigate
  const navigate = useNavigate();

  // Handle create function
  const handleCreate = () => {
    // Validate room name
    const trimmedRoomName = roomName.trim();
    if (!trimmedRoomName || trimmedRoomName === "") {
      setCreateError("Room name is required");
      return;
    }
    if (trimmedRoomName.length > MAX_ROOM_NAME_LENGTH) {
      setCreateError("Room name is too long");
      return;
    }
    if (trimmedRoomName.length < MIN_ROOM_NAME_LENGTH) {
      setCreateError("Room name is too short");
      return;
    }

    // Set is creating to true, disables button
    setIsCreating(true);

    // Create a unique room id
    const roomId = generateRoomId();
    lastRoomIdRef.current = roomId;
    socket.timeout(CREATE_ROOM_TIMEOUT).emit(
      "create-room",
      {
        roomId,
        roomName: trimmedRoomName,
        maxPlayers,
        isPublic,
        difficulty,
      },
      (err, response) => {
        if (!isMountedRef.current) return;
        setIsCreating(false);
        if (err) {
          // Notify server to stop server creation
          socket.emit("cancel-room-creation", { roomId });
          setCreateError("Server not responding. Please try again.");
          lastRoomIdRef.current = null;
          return;
        }
        if (response.error) {
          lastRoomIdRef.current = null;
          setCreateError(response.error);
          return;
        }
        if (response.roomInfo) {
          lastRoomIdRef.current = null;
          setCreateError("");
          navigate(`/room-wait/${response.roomInfo.code}`, {
            state: { roomInfo: response.roomInfo },
          });
        }
      },
    );
  };

  // On leave cancel room creation if it was in progress
  const handleBeforeUnload = () => {
    if (lastRoomIdRef.current) {
      socket.emit("cancel-room-creation", { roomId: lastRoomIdRef.current });
    }
  };

  // Add event listener for pagehide to cancel room creation if needed
  useEffect(() => {
    window.addEventListener("pagehide", handleBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", handleBeforeUnload);
      handleBeforeUnload(); // Call it to cancel room creation if needed
      isMountedRef.current = false;
    };
  }, []);

  return (
    <div className="min-h-[calc(100vh-72px)] bg-[#0b0b0b] px-4 py-10 sm:px-6 sm:py-20 font-mono text-[#e7c49d]">
      <div className="mx-auto w-full max-w-[610px]">
        <div className="mb-10 sm:mb-16 text-center">
          <h1 className="text-2xl font-black tracking-[0.14em] text-[#ffdd9d] sm:text-4xl sm:tracking-[0.18em]">
            CREATE CHAMBER
          </h1>
          <p className="mx-auto mt-4 max-w-md text-sm font-bold tracking-[0.12em] text-[#c7b499]">
            CREATE A NEW EXECUTION SPACE FOR CODE CHALLENGES.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleCreate();
          }}
          className="space-y-10"
        >
          <label className="block text-center">
            <span className="mb-3 block text-xs font-bold tracking-wider text-[#d8c09d]">
              ROOM NAME
            </span>
            <input
              type="text"
              value={roomName}
              maxLength={MAX_ROOM_NAME_LENGTH}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="ENTER IDENTIFIER..."
              className={`w-full border border-[#4b4133] bg-[#111111] px-4 py-4 text-lg text-[#f1eee7] outline-none placeholder:text-[#4e483e] focus:border-[#d8b77f] focus:ring-1 focus:ring-[#d8b77f] ${
                roomName.length > 0 ? "text-center" : "text-left"
              }`}
            />
          </label>

          <div className="grid gap-10 sm:grid-cols-2">
            <label className="block">
              <span className="mb-3 block text-xs font-bold tracking-wider text-[#d8c09d]">
                DIFFICULTY
              </span>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}
                className="w-full cursor-pointer border border-[#4b4133] bg-[#111111] px-4 py-4 text-[#e7c49d] outline-none focus:border-[#d8b77f] focus:ring-1 focus:ring-[#d8b77f]"
              >
                <option value="easy">EASY</option>
                <option value="medium">MEDIUM</option>
                <option value="hard">HARD</option>
              </select>
            </label>

            <label className="block">
              <span className="mb-3 block text-xs font-bold tracking-wider text-[#d8c09d]">
                MAX PLAYERS
              </span>
              <select
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(parseInt(e.target.value))}
                className="w-full cursor-pointer border border-[#4b4133] bg-[#111111] px-4 py-4 text-[#e7c49d] outline-none focus:border-[#d8b77f] focus:ring-1 focus:ring-[#d8b77f]"
              >
                <option value="2">2 PLAYERS</option>
                <option value="3">3 PLAYERS</option>
                <option value="4">4 PLAYERS</option>
                <option value="5">5 PLAYERS</option>
                <option value="6">6 PLAYERS</option>
              </select>
            </label>
          </div>

          <fieldset>
            <legend className="mb-3 text-xs font-bold tracking-wider text-[#d8c09d]">
              VISIBILITY
            </legend>

            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => setIsPublic(true)}
                className={`cursor-pointer border py-4 text-sm font-bold transition-colors duration-200 ${
                  isPublic
                    ? "border-[#d8b77f] bg-[#211d17] text-[#ffdd9d]"
                    : "border-[#4b4133] bg-[#111111] text-[#a9977e] hover:border-[#8b7658]"
                }`}
              >
                PUBLIC
              </button>

              <button
                type="button"
                onClick={() => setIsPublic(false)}
                className={`cursor-pointer border py-4 text-sm font-bold transition-colors duration-200 ${
                  !isPublic
                    ? "border-[#d8b77f] bg-[#211d17] text-[#ffdd9d]"
                    : "border-[#4b4133] bg-[#111111] text-[#a9977e] hover:border-[#8b7658]"
                }`}
              >
                PRIVATE
              </button>
            </div>
          </fieldset>

          <div className="pt-5">
            {createError && (
              <div
                className="mb-5 border border-[#b86d65] bg-[#2a1717] px-4 py-3 text-center text-xs font-bold tracking-[0.08em] text-[#f0aaa2]"
                role="alert"
              >
                ERROR: {createError}
              </div>
            )}

            <button
              type="submit"
              disabled={isCreating}
              className="w-full cursor-pointer border border-[#ffdd9d] bg-[#ffdd9d] py-4 text-xl font-black tracking-[0.12em] text-[#251b0f] transition-colors duration-200 hover:bg-[#e7bc76] disabled:cursor-not-allowed disabled:opacity-60 sm:py-5 sm:text-3xl"
            >
              {isCreating ? "INITIALIZING CHAMBER..." : "CREATE CHAMBER ›"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreateRoom;

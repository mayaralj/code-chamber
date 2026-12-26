import { useState } from "react";
import { NavLink } from "react-router";
import { useLocation, useNavigate } from "react-router";
import { User, Menu, X } from "lucide-react";
import useStableSession from "../../hooks/useStableSession";
import logo from "../../assets/codechamber-navbar-128.png";

const Navbar = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const isLogin = location.pathname === "/login";
  const { session, isPending } = useStableSession();
  const wasLoggedIn = localStorage.getItem("wasLoggedIn") === "true";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const linkClass =
    () =>
    ({ isActive }) =>
      `text-[17px] font-bold tracking-[0.05em] transition-colors duration-200 whitespace-nowrap ${
        isActive
          ? "text-[#ffd99d] border-b-1 border-[#ffd99d] -mt-1"
          : "text-[#ffedd1] hover:text-[#ffd99d]"
      }`;

  const mobileLinkClass = ({ isActive }) =>
    `block px-4 py-3 text-base font-bold tracking-[0.05em] transition-colors duration-200 ${
      isActive
        ? "bg-[#1a1a24] text-[#ffd99d] border-l-2 border-[#ffd99d]"
        : "text-[#ffedd1] hover:bg-[#14141f] hover:text-[#ffd99d]"
    }`;

  return (
    <nav className="fixed h-18 z-50 flex lg:grid lg:grid-cols-[1fr_auto_1fr] items-center justify-between w-full border-b border-[#4b4133] bg-[#080812] px-4 sm:px-6 lg:px-10 py-4 lg:py-5 font-mono gap-4 lg:gap-10">
      {/* Left: logo */}
      <button
        onClick={() => {
          setMobileMenuOpen(false);
          navigate("/");
        }}
        className="flex items-center gap-2 sm:gap-3 flex-shrink-0 cursor-pointer text-lg sm:text-2xl lg:text-3xl font-black tracking-tighter text-[#ffedd1] hover:text-[#ffd99d] transition-colors duration-200 whitespace-nowrap justify-self-start"
      >
        <img
          src={logo}
          alt=""
          className="h-7 w-7 sm:h-8 sm:w-8 lg:h-9 lg:w-9 object-contain"
        />
        <span>CODE CHAMBER</span>
      </button>

      {/* Center: truly centered regardless of side widths (desktop) */}
      <div className="hidden lg:flex items-center justify-center gap-10 whitespace-nowrap">
        <NavLink to="/" className={linkClass()}>
          HOME
        </NavLink>
        <NavLink to="/create" className={linkClass()}>
          CREATE
        </NavLink>
        <NavLink to="/browse" className={linkClass()}>
          BROWSE
        </NavLink>
        <NavLink to="/leaderboard" className={linkClass()}>
          LEADERBOARD
        </NavLink>
      </div>

      <div className="flex-shrink-0 flex items-center gap-3 lg:gap-6 justify-self-end whitespace-nowrap">
        {session || (wasLoggedIn && isPending) ? (
          <NavLink
            to="/profile"
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `p-2 rounded-full transition-colors duration-200 ${
                isActive
                  ? "text-[#ffd99d] bg-[#232330]"
                  : "text-[#ffedd1] bg-[#1a1a24] hover:bg-[#232330] hover:text-[#ffd99d]"
              }`
            }
          >
            <User size={22} strokeWidth={2} />
          </NavLink>
        ) : (
          <NavLink
            to={isLogin ? "/signup" : "/login"}
            onClick={() => setMobileMenuOpen(false)}
            className="bg-[#ffd89a] text-[#080812] font-bold text-xs sm:text-sm tracking-wide px-3.5 sm:px-5 lg:mx-4 py-2 hover:bg-[#ffe4b4] transition-colors duration-200"
          >
            {isLogin ? "SIGNUP" : "LOGIN"}
          </NavLink>
        )}

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          aria-expanded={mobileMenuOpen}
          className="lg:hidden p-2 text-[#ffedd1] hover:text-[#ffd99d] transition-colors cursor-pointer"
        >
          {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile navigation dropdown */}
      {mobileMenuOpen && (
        <>
          <div
            className="fixed inset-0 top-18 z-40 bg-black/50 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="fixed left-0 right-0 top-18 z-50 border-b border-[#4b4133] bg-[#080812] py-2 shadow-xl lg:hidden">
            <NavLink
              to="/"
              className={mobileLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              HOME
            </NavLink>
            <NavLink
              to="/create"
              className={mobileLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              CREATE
            </NavLink>
            <NavLink
              to="/browse"
              className={mobileLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              BROWSE
            </NavLink>
            <NavLink
              to="/leaderboard"
              className={mobileLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              LEADERBOARD
            </NavLink>
          </div>
        </>
      )}
    </nav>
  );
};

export default Navbar;

import React from "react";
import { MoveClassification } from "../types/chess";
import { CLASSIFICATION_META } from "../lib/themes";

interface ClassificationBadgeProps {
  classification: MoveClassification;
  size?: "sm" | "board";
  title?: string;
}

/**
 * Crisp Chess.com-style circular SVG badge (16px inline / 20px on-board top-right).
 */
export const ClassificationBadge: React.FC<ClassificationBadgeProps> = React.memo(
  ({ classification, size = "board", title }) => {
    const meta = CLASSIFICATION_META[classification] || CLASSIFICATION_META.good;
    const px = size === "board" ? 20 : 16;
    const ink = classification === "inaccuracy" ? "#1E232B" : "#FFFFFF";

    const renderGlyph = () => {
      switch (classification) {
        case "brilliant":
          return (
            <text
              x="12"
              y="15.8"
              textAnchor="middle"
              fill={ink}
              fontSize="11"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
              letterSpacing="-0.7"
            >
              !!
            </text>
          );
        case "great":
          return (
            <text
              x="12"
              y="16.2"
              textAnchor="middle"
              fill={ink}
              fontSize="13"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
            >
              !
            </text>
          );
        case "best":
          return (
            <path
              d="M12 5.2l1.98 4.1 4.52.63-3.28 3.16.79 4.48L12 15.42l-4.01 2.15.79-4.48-3.28-3.16 4.52-.63z"
              fill={ink}
            />
          );
        case "excellent":
          return (
            <path
              d="M7.2 12.6h2.2v5.1H7.2v-5.1zm3.4 0l2.4-4.7c.3-.6 1.1-.6 1.4 0 .2.5.1 1-.1 1.6l-.5 1.7h3c.8 0 1.3.7 1.1 1.5l-.8 3.6c-.2.8-.8 1.4-1.6 1.4h-4.9v-5.1z"
              fill={ink}
            />
          );
        case "good":
          return (
            <path
              d="M7.4 12.4l3 3.1 6.3-6.6"
              fill="none"
              stroke={ink}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        case "tricky":
          return (
            <path
              d="M13.2 5.4L7.8 13h4.1l-1.1 5.6 5.4-7.6h-4.1l1.1-5.6z"
              fill={ink}
            />
          );
        case "book":
          return (
            <path
              d="M6.4 7.5c1.9-.6 3.8-.3 5.6.9 1.8-1.2 3.7-1.5 5.6-.9v8.4c-1.8-.6-3.7-.3-5.6.8-1.9-1.1-3.8-1.4-5.6-.8V7.5zm5.6 1v8"
              fill="none"
              stroke={ink}
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        case "inaccuracy":
          return (
            <text
              x="12"
              y="15.8"
              textAnchor="middle"
              fill={ink}
              fontSize="10.5"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
              letterSpacing="-0.5"
            >
              ?!
            </text>
          );
        case "mistake":
          return (
            <text
              x="12"
              y="16"
              textAnchor="middle"
              fill={ink}
              fontSize="12.5"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
            >
              ?
            </text>
          );
        case "blunder":
          return (
            <text
              x="12"
              y="15.8"
              textAnchor="middle"
              fill={ink}
              fontSize="10.5"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
              letterSpacing="-0.7"
            >
              ??
            </text>
          );
        case "missed_win":
        case "missed_opportunity":
        default:
          return (
            <g stroke={ink} strokeWidth="2.2" strokeLinecap="round">
              <line x1="8.3" y1="8.3" x2="15.7" y2="15.7" />
              <line x1="15.7" y1="8.3" x2="8.3" y2="15.7" />
            </g>
          );
      }
    };

    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 24 24"
        aria-label={meta.label}
        role="img"
        className="shrink-0 select-none"
        style={{
          filter: size === "board" ? "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45))" : undefined,
        }}
      >
        {title && <title>{title}</title>}
        <circle
          cx="12"
          cy="12"
          r="10.8"
          fill={meta.solidBg}
          stroke="#FFFFFF"
          strokeWidth="1.35"
        />
        {renderGlyph()}
      </svg>
    );
  }
);

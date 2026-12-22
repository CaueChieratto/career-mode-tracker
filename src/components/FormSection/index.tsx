import { forwardRef } from "react";
import { useSeasonTheme } from "../../common/hooks/Seasons/UseSeasonTheme";
import ContainerIcon from "../ContainerIcon";
import FieldRenderer from "../FieldRenderer";
import Label from "../Label";
import Styles from "./FormSection.module.css";
import { Field, FormSectionProps } from "./types";

export type * from "./types";

const filterRowsByState = (
  rows: readonly (readonly Field[])[],
  isEditing?: boolean,
  formValues?: Record<string, string>,
  isGoalkeeper?: boolean,
) => {
  const isSigning = formValues?.["isSigning"] === "true";

  return rows
    .map((fields) =>
      fields.filter((field) => {
        if (field.addOnly && isEditing) return false;
        if (field.editOnly && !isEditing) return false;
        if (field.isSigningOnly && !isSigning) return false;
        if (isGoalkeeper) {
          if (field.id === "goals") return false;
        } else {
          if (field.id === "cleanSheets") return false;
        }
        return true;
      }),
    )
    .filter((fields) => fields.length > 0);
};

const FormSection = forwardRef<HTMLDivElement, FormSectionProps>(
  (props, ref) => {
    const {
      title,
      hideTitle,
      rows,
      isEditing,
      isGoalkeeper,
      isMatch,
      formValues,
      activePlaceholderValues,
      variant = "default",
      footer,
      onActionClick,
      onInputChange,
      onKeyDown,
      onKeyUp,
      onBooleanChange,
      onSelectOption,
    } = props;

    const { clubColor } = useSeasonTheme();

    const visibleRows = filterRowsByState(
      rows,
      isEditing,
      formValues,
      isGoalkeeper,
    );

    if (visibleRows.length === 0) {
      return null;
    }

    if (variant === "grouped") {
      return (
        <div>
          {!hideTitle && title && (
            <h2 className={Styles.grouped_section_title} ref={ref}>
              {title}
            </h2>
          )}
          <div
            className={`${Styles.grouped_form_section} ${
              footer ? Styles.grouped_with_footer : ""
            }`}
            style={{ "--club-color": clubColor } as React.CSSProperties}
          >
            {visibleRows.map((fields, rowIndex) => {
              const hasColSpan = fields.some((f) => f.colSpan !== undefined);
              const gridCols = hasColSpan
                ? "repeat(12, minmax(0, 1fr))"
                : `repeat(${fields.length}, minmax(0, 1fr))`;

              return (
                <div
                  key={rowIndex}
                  className={Styles.grouped_row}
                  style={{ gridTemplateColumns: gridCols }}
                >
                  {fields.map((field) => {
                    const isCompactBool = Boolean(
                      fields.length === 1 && field.compactRow && field.checkbox,
                    );
                    const isVertical = field.orientation === "vertical";
                    const spanStyle = hasColSpan
                      ? {
                          gridColumn: `span ${
                            field.colSpan ?? Math.floor(12 / fields.length)
                          }`,
                        }
                      : undefined;

                    if (isCompactBool) {
                      return (
                        <div
                          key={field.id}
                          className={Styles.grouped_compact_bool_cell}
                          style={spanStyle}
                        >
                          <Label
                            htmlFor={field.id}
                            className={`${Styles.grouped_label} ${Styles.grouped_compact_bool_label}`}
                          >
                            {field.showIcon && field.icon && (
                              <span className={Styles.grouped_inline_icon}>
                                {field.icon}
                              </span>
                            )}
                            {field.name}
                          </Label>
                          <div className={Styles.grouped_compact_bool_control}>
                            <FieldRenderer
                              onActionClick={onActionClick}
                              field={field}
                              formValues={formValues}
                              activePlaceholderValues={activePlaceholderValues}
                              variant="grouped"
                              groupedSelectClassName={
                                Styles.grouped_select_trigger
                              }
                              clubColor={clubColor}
                              isSelectDisabled={field.disabled}
                              onInputChange={onInputChange}
                              onKeyDown={onKeyDown}
                              onKeyUp={onKeyUp}
                              onBooleanChange={onBooleanChange}
                              onSelectOption={onSelectOption}
                            />
                          </div>
                        </div>
                      );
                    }

                    const isSegmentedOrCheckbox = Boolean(
                      field.inputType === "segmented" || field.checkbox,
                    );

                    return (
                      <div
                        key={field.id}
                        className={`${Styles.grouped_cell} ${
                          isSegmentedOrCheckbox ? Styles.grouped_cell_no_focus : ""
                        } ${isVertical ? Styles.vertical_group : ""}`}
                        style={spanStyle}
                      >
                        {field.subLabel ? (
                          <Label
                            htmlFor={field.id}
                            className={Styles.grouped_dual_label}
                          >
                            <span className={Styles.grouped_dual_metric}>
                              {field.showIcon && field.icon && (
                                <span className={Styles.grouped_inline_icon}>
                                  {field.icon}
                                </span>
                              )}
                              {field.name}
                            </span>
                            <span className={Styles.grouped_dual_sub}>
                              {field.subLabel}
                            </span>
                          </Label>
                        ) : (
                          <Label
                            htmlFor={field.id}
                            className={`${Styles.grouped_label} ${
                              isVertical ? Styles.centered_label : ""
                            }`}
                          >
                            {field.showIcon && field.icon && (
                              <span className={Styles.grouped_inline_icon}>
                                {field.icon}
                              </span>
                            )}
                            {field.name}
                          </Label>
                        )}
                        <FieldRenderer
                          onActionClick={onActionClick}
                          field={field}
                          formValues={formValues}
                          activePlaceholderValues={activePlaceholderValues}
                          variant="grouped"
                          groupedSelectClassName={Styles.grouped_select_trigger}
                          clubColor={clubColor}
                          isSelectDisabled={field.disabled}
                          onInputChange={onInputChange}
                          onKeyDown={onKeyDown}
                          onKeyUp={onKeyUp}
                          onBooleanChange={onBooleanChange}
                          onSelectOption={onSelectOption}
                        />
                        {field.note && (
                          <p className={Styles.note}>{field.note}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {footer}
        </div>
      );
    }

    return (
      <>
        {!hideTitle && title && (
          <h2 className={Styles.section_title} ref={ref}>
            {title}
          </h2>
        )}
        <div className={Styles.form_section}>
          {visibleRows.map((fields, rowIndex) => {
            const isMatchRow =
              isMatch ||
              fields.some((field) => field.isMatch || field.id === "nation");

            return (
              <div
                key={rowIndex}
                style={isMatchRow ? { alignItems: "flex-end" } : {}}
                className={`${fields.length > 1 ? Styles.form_row : ""} ${
                  isMatchRow ? Styles.isMatch : ""
                }`}
              >
                {fields.map((field) => {
                  const isVertical = field.orientation === "vertical";
                  return (
                    <div
                      key={field.id}
                      className={`${Styles.form_group} ${
                        isVertical ? Styles.vertical_group : ""
                      }`}
                      style={isMatchRow ? { justifyContent: "flex-end" } : {}}
                    >
                      <Label
                        htmlFor={field.id}
                        className={`${Styles.label} ${
                          isVertical ? Styles.centered_label : ""
                        }`}
                      >
                        <ContainerIcon className={Styles.icon}>
                          {field.icon}
                        </ContainerIcon>
                        {field.name}
                      </Label>
                      <FieldRenderer
                        onActionClick={onActionClick}
                        field={field}
                        formValues={formValues}
                        clubColor={clubColor}
                        isSelectDisabled={field.disabled}
                        onInputChange={onInputChange}
                        onKeyDown={onKeyDown}
                        onKeyUp={onKeyUp}
                        onBooleanChange={onBooleanChange}
                        onSelectOption={onSelectOption}
                      />
                      {field.note && (
                        <p className={Styles.note}>{field.note}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </>
    );
  },
);

export default FormSection;

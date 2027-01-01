"""Print a short report for the last seven days."""

from statistics import mean

readings = [18.4, 21.1, 22.7, 20.3, 19.8, 24.2, 23.5]
days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def summarize(values):
    warmest = max(values)
    day = days[values.index(warmest)]
    print(f"Average    {mean(values):.1f} °C")
    print(f"Warmest    {warmest:.1f} °C on {day}")
    print(f"Range      {max(values) - min(values):.1f} °C")


if __name__ == "__main__":
    print("Weekly weather report")
    print("─" * 27)
    summarize(readings)

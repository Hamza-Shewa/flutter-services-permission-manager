import 'package:flutter/material.dart';

class MoreRow extends StatelessWidget {
  const MoreRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class LtRow extends StatelessWidget {
  const LtRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.lt_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class GtRow extends StatelessWidget {
  const GtRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.gt_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

/// The row after the last item: built once.
class Loader extends StatelessWidget {
  const Loader({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.loader.retry', child: TextButton(onPressed: () {}, child: const Text('Retry')));
}

class SliverRow extends StatelessWidget {
  const SliverRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.sliver_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class WheelRow extends StatelessWidget {
  const WheelRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.wheel_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class TearRow extends StatelessWidget {
  const TearRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.tear_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class MapTearRow extends StatelessWidget {
  const MapTearRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.map_tear_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

class AddedRow extends StatelessWidget {
  const AddedRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.added_row.open', child: InkWell(onTap: () {}, child: const Text('Row')));
}

/// The only row of a list that is written with one item.
class SingleRow extends StatelessWidget {
  const SingleRow({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'more.single_row.retry', child: TextButton(onPressed: () {}, child: const Text('Retry')));
}

class PerItemMorePage extends StatelessWidget {
  const PerItemMorePage({super.key, required this.items});

  final List<String> items;

  Widget _tearRow(BuildContext context, int index) => const TearRow();

  Widget _mapRow(String item) => const MapTearRow();

  @override
  Widget build(BuildContext context) {
    final added = <Widget>[];
    for (final item in items) {
      added.add(const AddedRow());
    }
    return Column(children: [
      // A list with a loader after the last item: every row before it is a row.
      Expanded(child: ListView.builder(itemCount: items.length + 1, itemBuilder: (context, index) {
        if (index >= items.length) {
          return const Loader();
        }
        return const MoreRow();
      })),
      Expanded(child: ListView.builder(itemBuilder: (context, index) {
        if (index < items.length) {
          return const LtRow();
        }
        return const SizedBox();
      })),
      // The same check written with the length first.
      Expanded(child: ListView.builder(itemBuilder: (context, index) {
        if (items.length > index) {
          return const GtRow();
        }
        return const SizedBox();
      })),
      Expanded(child: CustomScrollView(slivers: [SliverList(delegate: SliverChildBuilderDelegate((context, index) => const SliverRow()))])),
      Expanded(child: ListWheelScrollView.useDelegate(itemExtent: 40, childDelegate: ListWheelChildBuilderDelegate(builder: (context, index) => const WheelRow()))),
      Expanded(child: ListView.builder(itemBuilder: _tearRow)),
      // A list of one: an error state laid out as a sliver.
      Expanded(child: CustomScrollView(slivers: [SliverList(delegate: SliverChildBuilderDelegate((context, index) => const SingleRow(), childCount: 1))])),
      Expanded(child: ListView.builder(itemCount: 1, itemBuilder: (context, index) => Semantics(identifier: 'more.single.close', child: TextButton(onPressed: () {}, child: const Text('Close'))))),
      Column(children: items.map(_mapRow).toList()),
      Column(children: added),
    ]);
  }
}

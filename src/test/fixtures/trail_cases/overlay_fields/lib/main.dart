import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/reports', builder: (c, s) => const ReportsPage()),
  GoRoute(path: '/reports/transfers', builder: (c, s) => const TransfersFilterPage()),
  GoRoute(path: '/other', builder: (c, s) => const OtherPage()),
]);

class ReportsPage extends StatelessWidget {
  const ReportsPage({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        // The sheet is told what to show where it is built.
        ListTile(onTap: () => const _FilterSheet(page: TransfersFilterPage())._open(context)),
        ListTile(onTap: () => const _FilterSheet(page: PaymentsFilter())._open(context)),
        // Not a widget the scan can read.
        ListTile(onTap: () => _FilterSheet(page: buildFilter(kind))._open(context)),
      ]);
}

class OtherPage extends StatelessWidget {
  const OtherPage({super.key});

  @override
  Widget build(BuildContext context) => ListTile(onTap: () => const _FilterSheet(page: TransfersFilterPage())._open(context));
}

class _FilterSheet extends StatelessWidget {
  final Widget page;

  const _FilterSheet({required this.page});

  void _open(BuildContext context) {
    showModalBottomSheet(
      context: context,
      builder: (BuildContext context) {
        return DraggableScrollableSheet(
          builder: (BuildContext context, ScrollController controller) {
            return SingleChildScrollView(controller: controller, child: page);
          },
        );
      },
    );
  }
}

class TransfersFilterPage extends StatelessWidget {}

class PaymentsFilter extends StatelessWidget {}

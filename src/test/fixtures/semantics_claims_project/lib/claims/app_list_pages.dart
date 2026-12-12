import 'package:flutter/material.dart';

import 'app_list.dart';

class OrdersPage extends StatelessWidget {
  const OrdersPage({super.key});

  @override
  Widget build(BuildContext context) {
    return const AppList(semanticsIdentifierPrefix: 'claims.orders');
  }
}

class RefundsPage extends StatelessWidget {
  const RefundsPage({super.key});

  @override
  Widget build(BuildContext context) {
    return const AppList(semanticsIdentifierPrefix: 'claims.refunds');
  }
}
